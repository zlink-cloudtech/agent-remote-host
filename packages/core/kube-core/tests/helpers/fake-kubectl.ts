/**
 * A fake `kubectl` executable for the dsh-kube host tests.
 *
 * The script answers the three invocations the plugin makes
 * (`config view -o json`, `config current-context [--kubeconfig <file>]`) from
 * fixture files that live next to the executable, so a test can decide what the
 * merged view says and what the staged file reports without ever touching a
 * real cluster or a real kubeconfig.
 *
 * Fixtures:
 * - `view.json`        fixed answer of `config view -o json`; when absent the
 *                      script derives it from the first `KUBECONFIG` file and
 *                      the `contexts` fixture
 * - `contexts`         context names the derived view lists (one per line)
 * - `merged-current`   value `config current-context` reports for the merged
 *                      KUBECONFIG (default: read the first KUBECONFIG file)
 * - `fail`             first line exit code, remaining lines stderr
 * - `invocations`      every argv line the script was called with
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The fake executable and its fixture controls. */
export interface FakeKubectl {
  /** Path to hand to the `kubectlPath` setting. */
  readonly bin: string
  /** Directory holding the fixtures. */
  readonly dir: string
  /** Set the `config view -o json` document. */
  setView(view: unknown): void
  /** Set the `config view -o json` output verbatim. */
  setViewRaw(text: string): void
  /** Remove the view fixture so the script derives the view from the files. */
  clearView(): void
  /** Context names the derived view lists (ignored while view.json exists). */
  setContexts(names: readonly string[]): void
  /** Make the merged `current-context` read report a fixed value. */
  setMergedCurrent(value: string): void
  /** Drop the merged override so the first KUBECONFIG file is read. */
  clearMergedCurrent(): void
  /** Make every invocation exit with `code` and print `message` on stderr. */
  fail(code: number, message: string): void
  /** Remove the failure fixture. */
  clearFailure(): void
  /** argv lines recorded so far. */
  invocations(): string[]
}

/** The shell script; kept POSIX so it runs on macOS and Linux alike. */
const SCRIPT = `#!/bin/sh
# Fake kubectl for dsh-kube tests: fixtures live next to this file.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
printf '%s\\n' "$*" >> "$dir/invocations"
if [ -f "$dir/fail" ]; then
  code=$(sed -n '1p' "$dir/fail")
  sed -n '2,$p' "$dir/fail" >&2
  exit "\${code:-1}"
fi
cfg=""
sub=""
prev=""
for a in "$@"; do
  case "$prev" in
    --kubeconfig) cfg="$a" ;;
  esac
  case "$a" in
    view|current-context) sub="$a" ;;
  esac
  prev="$a"
done
case "$sub" in
  current-context)
    if [ -f "$dir/merged-current" ] && [ -z "$cfg" ]; then
      cat "$dir/merged-current"
      exit 0
    fi
    target="$cfg"
    if [ -z "$target" ]; then
      target="\${KUBECONFIG%%:*}"
    fi
    if [ ! -f "$target" ]; then
      echo "error: no such file or directory" >&2
      exit 1
    fi
    line=$(grep -m1 '^current-context[[:space:]]*:' "$target" || true)
    value=$(printf '%s' "$line" | sed -e 's/^current-context[[:space:]]*:[[:space:]]*//')
    printf '%s\\n' "$value"
    ;;
  view)
    if [ -f "$dir/view.json" ]; then
      cat "$dir/view.json"
      exit 0
    fi
    target="\${KUBECONFIG%%:*}"
    current=""
    if [ -f "$target" ]; then
      line=$(grep -m1 '^current-context[[:space:]]*:' "$target" || true)
      current=$(printf '%s' "$line" | sed -e 's/^current-context[[:space:]]*:[[:space:]]*//')
    fi
    contexts=""
    if [ -f "$dir/contexts" ]; then
      while IFS= read -r name; do
        [ -z "$name" ] && continue
        if [ -n "$contexts" ]; then contexts="$contexts,"; fi
        entry=$(printf '{"name":"%s","context":{"cluster":"c-%s","user":"u"}}' "$name" "$name")
        contexts="$contexts$entry"
      done < "$dir/contexts"
    fi
    printf '{"current-context":"%s","contexts":[%s]}\\n' "$current" "$contexts"
    ;;
  *)
    echo "fake kubectl: unsupported invocation: $*" >&2
    exit 1
    ;;
esac
`

/** Write one fixture (or remove it when the value is undefined). */
function fixture(dir: string, name: string, value?: string): void {
  const path = join(dir, name)
  if (value === undefined) {
    if (existsSync(path)) unlinkSync(path)
    return
  }
  writeFileSync(path, value, 'utf8')
}

/**
 * Create the fake executable inside `dir`.
 * @param dir - an existing directory the test owns.
 * @returns the executable path plus fixture controls.
 */
export function makeFakeKubectl(dir: string): FakeKubectl {
  mkdirSync(dir, { recursive: true })
  const bin = join(dir, 'fake-kubectl')
  writeFileSync(bin, SCRIPT, 'utf8')
  chmodSync(bin, 0o755)
  return {
    bin,
    dir,
    setView: (view: unknown) => { fixture(dir, 'view.json', JSON.stringify(view, null, 2) + '\n') },
    setViewRaw: (text: string) => { fixture(dir, 'view.json', text) },
    clearView: () => { fixture(dir, 'view.json') },
    setContexts: (names: readonly string[]) => { fixture(dir, 'contexts', names.join('\n') + '\n') },
    setMergedCurrent: (value: string) => { fixture(dir, 'merged-current', value + '\n') },
    clearMergedCurrent: () => { fixture(dir, 'merged-current') },
    fail: (code: number, message: string) => { fixture(dir, 'fail', String(code) + '\n' + message + '\n') },
    clearFailure: () => { fixture(dir, 'fail') },
    invocations: () => {
      const path = join(dir, 'invocations')
      if (!existsSync(path)) return []
      return readFileSync(path, 'utf8').split('\n').filter(line => line !== '')
    },
  }
}