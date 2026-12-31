/**
 * Faithful `current-context` writer.
 *
 * `kubectl config use-context` re-serializes the whole file, which drops
 * comments and unknown top-level fields and reorders keys. This module edits
 * the one line instead: the rest of the file is copied byte for byte, the
 * same line ending style is kept, a trailing comment survives, and an absent
 * key is appended.
 *
 * The write is staged in a same-directory temporary file and validated with
 * kubectl twice before it can replace the target: `config current-context`
 * must already report the new value and `config view -o json` must parse the
 * staged file. A failed validation deletes the temporary file and leaves the
 * user's kubeconfig untouched.
 *
 * @module @zlink-cloudtech/kube-core/writer
 */

import { randomBytes } from 'node:crypto'
import { accessSync, constants, renameSync, unlinkSync } from 'node:fs'
import { chmod, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { runKubectl } from './kubectl.ts'
import { KubeError } from './store.ts'

/** Longest kubectl stderr excerpt echoed in an error message. */
const STDERR_LIMIT = 4000

/** Top-level `current-context` line; group 1 is the key plus spacing, group 2 the rest of the line. */
const CURRENT_CONTEXT_LINE = /^(current-context[ \t]*:[ \t]*)([^\r\n]*)$/gm

/** Values safe to write as a YAML plain scalar. */
const PLAIN_SCALAR = /^[A-Za-z0-9._/@+-]+$/

/** One matched `current-context` line. */
interface ContextLine {
  /** Offset of the line start. */
  start: number
  /** The line as matched (no line terminator). */
  line: string
  /** `current-context` plus the spaces around the colon. */
  prefix: string
  /** Everything after the colon spacing: value, trailing spaces and any comment. */
  rest: string
}

/** Truncate kubectl stderr before it reaches an error message. */
function excerpt(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= STDERR_LIMIT) return trimmed
  return trimmed.slice(0, STDERR_LIMIT) + ' …[truncated]'
}

/** Whether a `#` at this offset starts a comment (at line start or after whitespace). */
function isCommentStart(value: string, index: number): boolean {
  if (value[index] !== '#') return false
  if (index === 0) return true
  const previous = value[index - 1]
  return previous === ' ' || previous === '\t'
}

/** Split the value part of a line from a trailing comment. */
function splitComment(rest: string): { value: string; comment: string } {
  for (let index = 0; index < rest.length; index += 1) {
    if (isCommentStart(rest, index)) return { value: rest.slice(0, index), comment: rest.slice(index) }
  }
  return { value: rest, comment: '' }
}

/** Read a YAML scalar back to its string value (quoted or plain). */
function parseScalar(raw: string): string | undefined {
  const value = raw.trim()
  if (value === '') return undefined
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value)
      if (typeof parsed === 'string') return parsed
    } catch {
      // Not JSON-quoted after all; fall back to the literal text.
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'")
  return value
}

/** Format a context name as a YAML scalar (bare when unambiguous). */
function formatScalar(value: string): string {
  return PLAIN_SCALAR.test(value) ? value : JSON.stringify(value)
}

/** Every top-level `current-context` line of `text`, in file order. */
export function findCurrentContextLines(text: string): ContextLine[] {
  const pattern = new RegExp(CURRENT_CONTEXT_LINE.source, 'gm')
  const lines: ContextLine[] = []
  for (const match of text.matchAll(pattern)) {
    lines.push({
      start: match.index ?? 0,
      line: match[0],
      prefix: match[1] ?? '',
      rest: match[2] ?? '',
    })
  }
  return lines
}

/**
 * Read the `current-context` a kubeconfig text declares.
 * @param text - kubeconfig file content.
 * @returns the declared value, or undefined when the key is absent or empty.
 */
export function readCurrentContextFromText(text: string): string | undefined {
  const line = findCurrentContextLines(text)[0]
  if (line === undefined) return undefined
  return parseScalar(splitComment(line.rest).value)
}

/**
 * Rewrite the top-level `current-context` of a kubeconfig text, preserving every other byte.
 * @param text - the current file content.
 * @param context - the context name to write.
 * @returns the new content.
 * @throws KubeError E_AMBIGUOUS when the file declares the key more than once.
 * @throws KubeError E_INVALID_INPUT when the context name is blank.
 */
export function rewriteCurrentContext(text: string, context: string): string {
  const value = context.trim()
  if (value === '') throw new KubeError('E_INVALID_INPUT', 'context name is required')
  const lines = findCurrentContextLines(text)
  if (lines.length > 1) {
    throw new KubeError('E_AMBIGUOUS', 'kubeconfig declares current-context more than once; refusing to rewrite it')
  }
  const formatted = formatScalar(value)
  const line = lines[0]
  if (line !== undefined) {
    const { value: currentValue, comment } = splitComment(line.rest)
    // Keep the whitespace that separated the value from a trailing comment.
    const trailing = currentValue.slice(currentValue.trimEnd().length)
    const replacement = line.prefix + formatted + trailing + comment
    return text.slice(0, line.start) + replacement + text.slice(line.start + line.line.length)
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const separator = text === '' || text.endsWith(newline) ? '' : newline
  return text + separator + 'current-context: ' + formatted + newline
}

/** Options for {@link writeCurrentContext}. */
export interface WriteCurrentContextOptions {
  /** The kubeconfig file kubectl writes to (first file of the merged view). */
  file: string
  /** The context name to write. */
  context: string
  /** kubectl executable, already resolved. */
  bin: string
  /** Wall clock ceiling for each validation call. */
  timeoutMs?: number
  /** Cancellation; aborting kills a validation call and removes the staged file. */
  signal?: AbortSignal
}

/** Outcome of {@link writeCurrentContext}. */
export interface WriteCurrentContextResult {
  /** The context the file declared before the write, when it declared one. */
  previous?: string
  /** Whether the file was rewritten (false when it already declared the target). */
  changed: boolean
}

/**
 * Write one context into a kubeconfig file, validated before it lands.
 * @param options - target file, context, kubectl executable and limits.
 * @returns the previous value and whether the file changed.
 * @throws KubeError E_APPLY_FAILED when the file cannot be staged, validated or replaced.
 * @throws KubeError E_AMBIGUOUS when the file declares the key more than once.
 */
export async function writeCurrentContext(options: WriteCurrentContextOptions): Promise<WriteCurrentContextResult> {
  const { file, context, bin } = options
  let original: string
  let originalMode = 0o600
  try {
    const stats = await stat(file)
    originalMode = stats.mode & 0o777
    original = await readFile(file, 'utf8')
  } catch {
    throw new KubeError('E_APPLY_FAILED', 'the kubeconfig write target cannot be read; check its path and permissions')
  }
  if (!isWritable(file)) {
    throw new KubeError('E_APPLY_FAILED', 'the kubeconfig write target is read-only; check its file permissions')
  }
  const previous = readCurrentContextFromText(original)
  if (previous === context.trim()) return { previous, changed: false }
  const next = rewriteCurrentContext(original, context)
  const tmp = join(dirname(file), `.${basename(file)}.dsh-kube-${process.pid}-${randomBytes(4).toString('hex')}.tmp`)
  try {
    await writeFile(tmp, next, { encoding: 'utf8', mode: 0o600 })
  } catch {
    throw new KubeError('E_APPLY_FAILED', 'could not stage the rewritten kubeconfig next to its target; check directory permissions')
  }
  try {
    const current = await runKubectl({
      bin,
      args: ['config', 'current-context', '--kubeconfig', tmp],
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    })
    if (current.code !== 0 || current.stdout.trim() !== context.trim()) {
      const detail = current.code !== 0
        ? excerpt(current.stderr) || `kubectl exited ${current.code}`
        : 'the staged file did not report the target context'
      throw new KubeError('E_APPLY_FAILED', `kubeconfig validation failed: ${detail}`)
    }
    const view = await runKubectl({
      bin,
      args: ['config', 'view', '--kubeconfig', tmp, '-o', 'json'],
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    })
    if (view.code !== 0) {
      throw new KubeError('E_APPLY_FAILED', `kubeconfig validation failed: ${excerpt(view.stderr) || `kubectl exited ${view.code}`}`)
    }
    renameSync(tmp, file)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* best effort */ }
    throw error instanceof KubeError
      ? error
      : new KubeError('E_APPLY_FAILED', error instanceof Error ? error.message : String(error))
  }
  // Keep the mode the user's file already had (kubectl preserves it too).
  try {
    await chmod(file, originalMode)
  } catch {
    // A failed chmod does not invalidate the content that just landed.
  }
  return { previous, changed: true }
}

/** Whether this process may write the file. */
function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK)
    return true
  } catch {
    return false
  }
}