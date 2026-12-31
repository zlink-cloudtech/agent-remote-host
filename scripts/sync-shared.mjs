#!/usr/bin/env node
'use strict'

/**
 * sync-shared — regenerate the per-package copies of the family-shared Host
 * and client modules from their single source under `shared/`.
 *
 * The copies are BUILD ARTIFACTS, not sources: each consuming package carries
 * them under `src/**` so the package stays self-contained for typecheck, test
 * and publish, but its `.gitignore` excludes them from version control.
 * `shared/**` is therefore the only place to review or edit; a stale or
 * missing copy never shows up in code review, so every build / gate entry
 * point runs this script first and `--check` fails on drift.
 *
 * Invoked from the repository root the script rewrites every consumer copy;
 * invoked from a package directory (`pnpm -r` runs package scripts that way)
 * it only rewrites that package's copies, so parallel package builds never
 * race on one file. Writes are atomic (tmp + rename) for the same reason.
 *
 * `--check` verifies two properties: every on-disk copy matches its shared
 * source, and every target is ignored by git (a manifest entry without a
 * matching `.gitignore` line would otherwise let a copy slip into the index).
 *
 * Only consumers listed in {@link MANIFEST} are touched. Add a target when a
 * new capability package starts consuming a shared module, add the matching
 * `.gitignore` line in that package, and never edit a copy by hand.
 *
 * Usage:
 *   node scripts/sync-shared.mjs             # (re)generate the copies
 *   node scripts/sync-shared.mjs --check     # fail on drift or unignored copies
 */

import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(SCRIPT_DIR, '..')

/**
 * The sync manifest: every shared-module copy this repo carries.
 *
 * `shared/host/**` is generic Host plumbing. `shared/client/telemetry.ts` is
 * the anonymous install heartbeat every published client half uses, and
 * `shared/client/remote-panel-contract.ts` is the remote-shell contract.
 * Modules that only one capability consumes stay in that package instead.
 *
 * Every target must also be listed in its package's `.gitignore`; `--check`
 * audits that, and a manifest entry without the matching ignore line is a
 * defect rather than a missing step.
 */
const MANIFEST = [
  {
    file: 'dsh-home.ts',
    source: 'shared/host/dsh-home.ts',
    targets: ['packages/dsh/dsh-ssh/src/dsh-home.ts', 'packages/dsh/dsh-kube/src/dsh-home.ts'],
  },
  {
    // Tool-surface conventions: the prompt-section order band, the
    // visibility-gated guidance provider, and the per-agent scoped install
    // lifecycle shared by every package that registers model-facing tools.
    file: 'tool-surface.ts',
    source: 'shared/host/tool-surface.ts',
    targets: ['packages/dsh/dsh-ssh/src/tool-surface.ts', 'packages/dsh/dsh-kube/src/tool-surface.ts'],
  },
  {
    // Host single-instance guard: error-level duplicate apply() must not throw
    // into the loader (one plugin failing would take the GUI boot with it).
    file: 'mount-once.ts',
    source: 'shared/host/mount-once.ts',
    targets: ['packages/dsh/dsh-ssh/src/mount-once.ts', 'packages/dsh/dsh-kube/src/mount-once.ts'],
  },
  {
    // Optional bridge to the Host connection trust decision (`admit`).
    file: 'connection-trust.ts',
    source: 'shared/host/connection-trust.ts',
    targets: ['packages/dsh/dsh-ssh/src/connection-trust.ts', 'packages/dsh/dsh-kube/src/connection-trust.ts'],
  },
  {
    // Strict loopback fence: socket address, Host header, same-origin markers.
    file: 'loopback.ts',
    source: 'shared/host/loopback.ts',
    targets: ['packages/dsh/dsh-ssh/src/loopback.ts', 'packages/dsh/dsh-kube/src/loopback.ts'],
  },
  {
    // Bounded JSON body readers/writers for the host route families.
    file: 'http.ts',
    source: 'shared/host/http.ts',
    targets: ['packages/dsh/dsh-ssh/src/http.ts', 'packages/dsh/dsh-kube/src/http.ts'],
  },
  {
    // Anonymous install telemetry: one heartbeat per browser per UTC day.
    file: 'telemetry.ts',
    source: 'shared/client/telemetry.ts',
    targets: [
      'packages/dsh/dsh-ssh/src/client/telemetry.ts',
      'packages/dsh/dsh-remote-panel/src/client/telemetry.ts',
      'packages/dsh/dsh-kube/src/client/telemetry.ts',
    ],
  },
  {
    // The remote-shell contract: the shell and every capability that
    // contributes a first-level tab carry the same generated copy.
    file: 'remote-panel-contract.ts',
    source: 'shared/client/remote-panel-contract.ts',
    targets: [
      'packages/dsh/dsh-remote-panel/src/client/contract.ts',
      'packages/dsh/dsh-ssh/src/client/contract.ts',
      'packages/dsh/dsh-kube/src/client/contract.ts',
    ],
  },
]

/** One source-to-consumer copy step. */
export function copyEntries(root = REPO_ROOT) {
  return MANIFEST.flatMap(entry => entry.targets.map(target => ({
    source: join(root, entry.source),
    target: join(root, target),
    file: entry.file,
    sourceRel: entry.source,
  })))
}

/**
 * The package directory the current process is scoped to, if any.
 *
 * `pnpm -r` and `pnpm --filter <pkg> <script>` run with the package directory
 * as cwd; scoping there keeps parallel builds from rewriting (and racing on)
 * another package's copies. A cwd outside `packages/<layer>/<pkg>` (repo root, CI
 * checkout, tests) means "all entries".
 */
export function scopeFor(cwd = process.cwd(), root = REPO_ROOT) {
  const rel = relative(root, resolve(cwd))
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined
  const parts = rel.split(sep).filter(Boolean)
  // Packages live one layer down: packages/<layer>/<name> (core, dsh, cli).
  return parts.length >= 3 && parts[0] === 'packages' ? join(root, 'packages', parts[1], parts[2]) : undefined
}

/** Copy entries under one package scope (all entries when undefined). */
export function scopedEntries(scope, root = REPO_ROOT) {
  const entries = copyEntries(root)
  if (scope === undefined) return entries
  const boundary = scope.endsWith(sep) ? scope : scope + sep
  return entries.filter(entry => entry.target === scope || entry.target.startsWith(boundary))
}

/** Generated-file header prepended to every copy. */
export function headerFor(file, sourceRel = `shared/client/${file}`) {
  const body = `Generated by scripts/sync-shared.mjs from ${sourceRel}. Do not edit this copy; edit the shared source and rebuild (pnpm build, or node scripts/sync-shared.mjs).`
  return file.endsWith('.css') ? `/* ${body} */` : `// ${body}`
}

/** Render a consumer copy from its shared source. */
export function renderCopy(sourceText, file, sourceRel) {
  return `${headerFor(file, sourceRel)}
${sourceText}`
}

/** Recover the shared source text from a rendered copy (undefined when the header is missing or mangled). */
export function stripHeader(rendered, file, sourceRel) {
  const header = headerFor(file, sourceRel)
  if (!rendered.startsWith(header)) return undefined
  return rendered.slice(header.length + 1)
}

/** Write one target through a sibling temp file so readers never see a partial copy. */
async function writeAtomic(target, text) {
  const temp = join(dirname(target), `.${basename(target)}.tmp-${process.pid}`)
  try {
    await writeFile(temp, text)
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

/** Apply every in-scope copy step. Returns the number of rewritten files. */
export async function applySync(root = REPO_ROOT, scope = scopeFor()) {
  let written = 0
  for (const { source, target, file, sourceRel } of scopedEntries(scope, root)) {
    const sourceText = await readFile(source, 'utf8')
    await mkdir(dirname(target), { recursive: true })
    await writeAtomic(target, renderCopy(sourceText, file, sourceRel))
    written += 1
  }
  return written
}

/** Compare every in-scope copy against its source. Returns the drifted entries. */
export async function checkSync(root = REPO_ROOT, scope = scopeFor()) {
  const entries = scopedEntries(scope, root)
  const drift = []
  for (const { source, target, file, sourceRel } of entries) {
    const sourceText = await readFile(source, 'utf8')
    let rendered
    try {
      rendered = await readFile(target, 'utf8')
    } catch {
      drift.push({ target, reason: 'missing' })
      continue
    }
    const stripped = stripHeader(rendered, file, sourceRel)
    if (stripped === undefined) {
      drift.push({ target, reason: 'header missing or mangled' })
    } else if (stripped !== sourceText) {
      drift.push({ target, reason: 'content drifted from shared source' })
    }
  }
  const audit = auditIgnored(entries, root)
  if (audit.checked) {
    for (const target of audit.unignored) {
      drift.push({ target, reason: 'not ignored by git (add it to the package .gitignore)' })
    }
  }
  return drift
}

/** Repository top level for a directory, or undefined outside a git checkout. */
function gitTopLevel(root) {
  const result = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })
  if (result.error !== undefined || result.status !== 0) return undefined
  const top = (result.stdout ?? '').trim()
  return top === '' ? undefined : top
}

/**
 * Audit that every target is ignored by git. Returns `checked: false` when the
 * root is not a git checkout (source tarball, CI export) so the caller only
 * relies on the content check there.
 */
export function auditIgnored(entries, root = REPO_ROOT) {
  if (entries.length === 0) return { checked: true, unignored: [] }
  const gitRoot = gitTopLevel(root)
  if (gitRoot === undefined) return { checked: false, unignored: [] }
  // Resolve symlinked roots (macOS /tmp, /var) exactly like git does, otherwise
  // the paths handed to check-ignore would fall outside the reported top level.
  const physicalRoot = realpathOr(root)
  const paths = entries.map(entry => {
    const physical = join(physicalRoot, relative(root, entry.target))
    return relative(gitRoot, physical).split(sep).join('/')
  })
  const result = spawnSync('git', ['-C', gitRoot, 'check-ignore', '--no-index', '--stdin'], {
    input: `${paths.join('\n')}\n`,
    encoding: 'utf8',
  })
  // Exit 0: at least one path matched; 1: none matched; anything else (128 is a
  // git error or a missing binary) means the audit cannot answer.
  if (result.error !== undefined || result.status === null || result.status > 1) {
    return { checked: false, unignored: [] }
  }
  const ignored = new Set((result.stdout ?? '').split('\n').map(line => line.trim()).filter(Boolean))
  const unignored = entries.filter((_entry, index) => !ignored.has(paths[index])).map(entry => entry.target)
  return { checked: true, unignored }
}

/** realpath with a lexical fallback for directories that do not exist yet. */
function realpathOr(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

async function main() {
  const mode = process.argv[2]
  const scope = scopeFor()
  if (mode === '--check') {
    const drift = await checkSync(REPO_ROOT, scope)
    if (drift.length > 0) {
      for (const entry of drift) {
        console.error(`[sync-shared] drift: ${entry.target} (${entry.reason})`)
      }
      console.error(`[sync-shared] ${drift.length} consumer copy(ies) out of sync; run "node scripts/sync-shared.mjs"`)
      process.exit(1)
    }
    console.log('[sync-shared] all consumer copies in sync')
    return
  }
  if (mode !== undefined) {
    console.error('usage: node scripts/sync-shared.mjs [--check]')
    process.exit(2)
  }
  const written = await applySync(REPO_ROOT, scope)
  console.log(`[sync-shared] wrote ${written} consumer copies`)
  const audit = auditIgnored(scopedEntries(scope, REPO_ROOT))
  for (const target of audit.unignored) {
    console.error(`[sync-shared] warning: ${target} is not ignored by git; add it to the package .gitignore`)
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
