/**
 * Shell profile detection, the managed KUBECONFIG export block, and the
 * guarded write path for the terminal activation side effect.
 *
 * The profile is edited textually: everything outside the single managed block
 * is preserved byte for byte, the block is appended at EOF, and the write is
 * backed up and staged in a same-directory temporary file before an atomic
 * rename. Symlinks are resolved to their target so a dotfile-managed profile
 * keeps its link.
 *
 * @module @zlink-cloudtech/dsh-kube/profile
 */

import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, renameSync } from 'node:fs'
import { access, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, join } from 'node:path'
import { expandHome } from './dsh-home.ts'
import type { KubeFileSnapshot, KubeProfileInfo, KubeShellKind } from './protocol.ts'
import { KubeError } from './store.ts'

/** Largest shell profile accepted, in bytes. */
export const MAX_PROFILE_BYTES = 1024 * 1024

/** Start marker of the managed block. */
export const BLOCK_START = '# >>> dsh-kube active cluster (v1) >>>'

/** End marker of the managed block. */
export const BLOCK_END = '# <<< dsh-kube active cluster (v1) <<<'

/** Prefix of the diagnostic cluster line inside the block. */
const BLOCK_CLUSTER_PREFIX = '# cluster: '

/** Profile backups kept per directory. */
const BACKUP_KEEP = 3

/** One line of a profile, with its byte range (the range includes the newline). */
interface ProfileLine {
  /** Line text without the line terminator. */
  content: string
  /** Offset of the first character. */
  start: number
  /** Offset just past the line terminator (or EOF). */
  end: number
}

/** One complete managed block. */
export interface ManagedBlock {
  /** Offset of the start marker. */
  start: number
  /** Offset just past the end marker line (including its newline). */
  end: number
  /** Raw block text. */
  text: string
  /** Cluster id recorded in the block, when present. */
  clusterId?: string
  /** Export line, when present. */
  exportLine?: string
}

/** Result of scanning a profile for managed blocks. */
export interface BlockScan {
  /** Complete blocks, in file order. */
  blocks: ManagedBlock[]
  /** True when a start marker has no matching end marker. */
  malformed: boolean
}

/** A profile read with its optimistic-lock snapshot. */
export interface ProfileFile {
  /** Decoded UTF-8 content. */
  text: string
  /** Original permission bits. */
  mode: number
  /** File identity for the lost-update check. */
  snapshot: KubeFileSnapshot
}

/** Options for resolving the profile path. */
export interface ResolveProfileOptions {
  /** Explicit plugin setting; empty means auto-detect. */
  configuredPath?: string
  /** Home directory used for ~ expansion. */
  home: string
  /** Environment used for SHELL / ZDOTDIR / XDG_CONFIG_HOME. */
  env: NodeJS.ProcessEnv
  /** Platform used to decide PowerShell support. */
  platform: NodeJS.Platform
}

/** Options for the atomic profile write. */
export interface WriteProfileOptions {
  /** Real path of the profile file. */
  target: string
  /** New complete content. */
  text: string
  /** Permission bits to restore. */
  mode: number
  /** Directory that receives the pre-write backups. */
  backupDir: string
}

/** Whether the shell-profile effector is supported on this platform. */
export function shellProfileSupported(info: KubeProfileInfo | undefined, platform: NodeJS.Platform): boolean {
  if (platform === 'win32') return false
  if (info === undefined) return false
  return info.shell !== 'powershell' && info.exists
}

/** Detect the file's dominant line ending. */
export function detectEol(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

/** Split text into lines, keeping each line's byte range. */
function linesOf(text: string): ProfileLine[] {
  const lines: ProfileLine[] = []
  let position = 0
  while (position < text.length) {
    const newline = text.indexOf('\n', position)
    const end = newline === -1 ? text.length : newline + 1
    let content = text.slice(position, newline === -1 ? text.length : newline)
    if (content.endsWith('\r')) content = content.slice(0, -1)
    lines.push({ content, start: position, end })
    position = end
  }
  return lines
}

/** Scan a profile for complete managed blocks and malformed starts. */
export function scanBlocks(text: string): BlockScan {
  const lines = linesOf(text)
  const blocks: ManagedBlock[] = []
  let malformed = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (line.content.trim() !== BLOCK_START) continue
    let endIndex = -1
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (lines[cursor]!.content.trim() === BLOCK_END) {
        endIndex = cursor
        break
      }
    }
    if (endIndex === -1) {
      malformed = true
      continue
    }
    const start = line.start
    const end = lines[endIndex]!.end
    const inner = lines.slice(index + 1, endIndex)
    const clusterLine = inner.find(candidate => candidate.content.startsWith(BLOCK_CLUSTER_PREFIX))
    const exportLine = inner.map(candidate => candidate.content.trim()).find(candidate =>
      candidate.startsWith('export KUBECONFIG=') ||
      candidate.startsWith('set -gx KUBECONFIG ') ||
      candidate.startsWith('set -x KUBECONFIG ') ||
      candidate.startsWith('$env:KUBECONFIG'))
    blocks.push({
      start,
      end,
      text: text.slice(start, end),
      ...(clusterLine !== undefined ? { clusterId: clusterLine.content.slice(BLOCK_CLUSTER_PREFIX.length).trim() } : {}),
      ...(exportLine !== undefined ? { exportLine } : {}),
    })
    index = endIndex
  }
  return { blocks, malformed }
}

/** The first KUBECONFIG assignment outside the managed blocks, as a 1-based line number. */
export function findExistingKubeconfigLine(text: string, blocks: readonly ManagedBlock[]): number | undefined {
  const lines = linesOf(text)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const inside = blocks.some(block => line.start >= block.start && line.start < block.end)
    if (inside) continue
    if (/KUBECONFIG\s*=/.test(line.content)) return index + 1
  }
  return undefined
}

/** Quote a value for a POSIX shell single-quoted string. */
function quotePosix(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

/** Quote a value for a fish single-quoted string. */
function quoteFish(value: string): string {
  return "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'"
}

/** Quote a value for a PowerShell single-quoted string. */
function quotePowerShell(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'"
}

/** Reject files that cannot be represented in KUBECONFIG / a shell line. */
export function assertExportableFiles(files: readonly string[]): void {
  if (files.length === 0) {
    throw new KubeError('E_NO_KUBECONFIG', 'no kubeconfig file could be resolved for this cluster')
  }
  for (const file of files) {
    if (file.includes('\n') || file.includes('\r') || file.includes('\0')) {
      throw new KubeError('E_INVALID_INPUT', 'a kubeconfig path contains a line break or NUL byte')
    }
    if (file.includes(delimiter)) {
      throw new KubeError('E_INVALID_INPUT', 'a kubeconfig path contains the KUBECONFIG path delimiter')
    }
  }
}

/** Render the export line for one shell kind. */
export function renderExportLine(files: readonly string[], shell: KubeShellKind): string {
  assertExportableFiles(files)
  const value = files.join(delimiter)
  if (shell === 'fish') return 'set -gx KUBECONFIG ' + quoteFish(value)
  if (shell === 'powershell') return '$env:KUBECONFIG = ' + quotePowerShell(value)
  return 'export KUBECONFIG=' + quotePosix(value)
}

/** Render the managed block (without a leading newline; it ends with one). */
export function renderBlock(options: {
  files: readonly string[]
  clusterId: string
  shell: KubeShellKind
  eol: string
}): string {
  return [
    BLOCK_START,
    BLOCK_CLUSTER_PREFIX + options.clusterId,
    renderExportLine(options.files, options.shell),
    BLOCK_END,
  ].join(options.eol) + options.eol
}

/** Throw when the profile has more than one block or a malformed one. */
function assertSingleBlock(scan: BlockScan): ManagedBlock | undefined {
  if (scan.malformed) {
    throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains an unterminated dsh-kube block; fix it by hand first')
  }
  if (scan.blocks.length > 1) {
    throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains more than one dsh-kube block; fix it by hand first')
  }
  return scan.blocks[0]
}

/** Replace the single managed block, or append one at EOF. */
export function spliceBlock(text: string, block: string, eol: string): string {
  const existing = assertSingleBlock(scanBlocks(text))
  if (existing !== undefined) {
    return text.slice(0, existing.start) + block + text.slice(existing.end)
  }
  if (text === '') return block
  return text + (text.endsWith('\n') ? '' : eol) + block
}

/** Remove the single managed block; returns the same text when none exists. */
export function removeBlock(text: string): string {
  const existing = assertSingleBlock(scanBlocks(text))
  if (existing === undefined) return text
  return text.slice(0, existing.start) + text.slice(existing.end)
}

/** Map a filesystem error onto a stable profile error. */
function profileError(error: unknown, action: string): KubeError {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : ''
  if (code === 'ENOENT') return new KubeError('E_PROFILE_NOT_FOUND', 'the shell profile does not exist; create it or set shellProfilePath')
  if (code === 'EACCES' || code === 'EPERM') {
    return new KubeError('E_PROFILE_UNREADABLE', 'the shell profile cannot be ' + action + '; check its permissions')
  }
  return new KubeError('E_PROFILE_UNREADABLE', 'the shell profile cannot be ' + action)
}

/** Read a profile as UTF-8 text with its snapshot. */
export async function readProfileFile(target: string): Promise<ProfileFile> {
  let stats
  try {
    stats = await stat(target)
  } catch (error) {
    throw profileError(error, 'read')
  }
  if (!stats.isFile()) throw new KubeError('E_PROFILE_NOT_FOUND', 'the shell profile is not a regular file')
  if (stats.size > MAX_PROFILE_BYTES) {
    throw new KubeError('E_PROFILE_TOO_LARGE', 'the shell profile is larger than 1 MiB')
  }
  let buffer: Buffer
  try {
    buffer = await readFile(target)
  } catch (error) {
    throw profileError(error, 'read')
  }
  const text = buffer.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(buffer)) {
    throw new KubeError('E_PROFILE_NOT_TEXT', 'the shell profile is not valid UTF-8 text')
  }
  return {
    text,
    mode: stats.mode & 0o777,
    snapshot: {
      path: target,
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    },
  }
}

/** Whether this process may access the path with the given mode. */
async function canAccess(path: string, mode: number): Promise<boolean> {
  try {
    await access(path, mode)
    return true
  } catch {
    return false
  }
}

/** Infer the export syntax from the profile file name. */
export function inferShell(path: string): KubeShellKind {
  const name = basename(path).toLowerCase()
  if (name.endsWith('.zshrc') || name.endsWith('.zsh')) return 'zsh'
  if (name.endsWith('.fish')) return 'fish'
  if (name.endsWith('.ps1')) return 'powershell'
  if (name.endsWith('.bashrc') || name.endsWith('.bash_profile') || name.endsWith('.bash')) return 'bash'
  return 'posix'
}

/** The conventional profile path for a shell. */
function conventionalProfile(shell: KubeShellKind, home: string, env: NodeJS.ProcessEnv): string {
  if (shell === 'zsh') {
    return env.ZDOTDIR !== undefined && env.ZDOTDIR.trim() !== ''
      ? join(expandHome(env.ZDOTDIR, home), '.zshrc')
      : join(home, '.zshrc')
  }
  if (shell === 'fish') {
    return env.XDG_CONFIG_HOME !== undefined && env.XDG_CONFIG_HOME.trim() !== ''
      ? join(expandHome(env.XDG_CONFIG_HOME, home), 'fish', 'config.fish')
      : join(home, '.config', 'fish', 'config.fish')
  }
  if (shell === 'powershell') {
    return join(home, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1')
  }
  if (shell === 'bash') return join(home, '.bashrc')
  return join(home, '.profile')
}

/** Detect the shell from SHELL, then from conventional files. */
async function detectShell(options: ResolveProfileOptions): Promise<KubeShellKind | undefined> {
  const shell = basename((options.env.SHELL ?? '').replace(/^-/, '')).toLowerCase()
  if (shell === 'zsh' || shell === 'bash' || shell === 'fish') return shell
  if (options.platform === 'win32') return 'powershell'
  if (await canAccess(join(options.home, '.zshrc'), 0)) return 'zsh'
  if (await canAccess(join(options.home, '.bashrc'), 0)) return 'bash'
  if (await canAccess(conventionalProfile('fish', options.home, options.env), 0)) return 'fish'
  return undefined
}

/** Resolve one profile path to its real target and access flags. */
async function describeProfile(path: string, shell: KubeShellKind, source: 'configured' | 'detected'): Promise<KubeProfileInfo> {
  let target = path
  let exists = false
  try {
    const info = await stat(path)
    exists = info.isFile()
    if (exists) {
      try { target = await realpath(path) } catch { /* keep the configured path */ }
    }
  } catch {
    // A missing profile stays reportable so the panel can explain it.
  }
  return {
    path,
    target,
    shell,
    source,
    exists,
    readable: exists && await canAccess(target, 4),
    writable: exists && await canAccess(target, 2),
  }
}

/** Resolve the configured or auto-detected profile. */
export async function resolveProfile(options: ResolveProfileOptions): Promise<KubeProfileInfo | undefined> {
  const configured = (options.configuredPath ?? '').trim()
  if (configured !== '') {
    const path = expandHome(configured, options.home)
    return await describeProfile(path, inferShell(path), 'configured')
  }
  const shell = await detectShell(options)
  if (shell === undefined) return undefined
  return await describeProfile(conventionalProfile(shell, options.home, options.env), shell, 'detected')
}

/** Whether an echoed snapshot still matches the file on disk. */
export function profileSnapshotMatches(expected: KubeFileSnapshot | undefined, actual: KubeFileSnapshot | undefined): boolean {
  if (expected === undefined) return true
  if (actual === undefined) return false
  return expected.path === actual.path &&
    expected.mtimeMs === actual.mtimeMs &&
    expected.size === actual.size &&
    expected.sha256 === actual.sha256
}

/** Keep only the newest backups. */
async function pruneBackups(directory: string): Promise<void> {
  try {
    const names = (await readdir(directory)).filter(name => name.endsWith('.bak')).sort()
    for (const name of names.slice(0, Math.max(0, names.length - BACKUP_KEEP))) {
      try { await unlink(join(directory, name)) } catch { /* best effort */ }
    }
  } catch {
    // Pruning a backup directory must never fail the write itself.
  }
}

/** Write a 0600 backup of the profile before it is replaced. */
async function backupProfile(target: string, backupDir: string): Promise<void> {
  let bytes: Buffer
  try {
    bytes = await readFile(target)
  } catch (error) {
    throw profileError(error, 'read')
  }
  try {
    await mkdir(backupDir, { recursive: true, mode: 0o700 })
    const name = 'profile-' + Date.now() + '-' + randomBytes(4).toString('hex') + '.bak'
    await writeFile(join(backupDir, name), bytes, { mode: 0o600 })
    await pruneBackups(backupDir)
  } catch (error) {
    if (error instanceof KubeError) throw error
    throw new KubeError('E_PROFILE_WRITE_FAILED', 'could not back up the shell profile before writing')
  }
}

/** Back the profile up, then replace it atomically through a same-directory temp file. */
export async function writeProfileAtomic(options: WriteProfileOptions): Promise<void> {
  await backupProfile(options.target, options.backupDir)
  const tmp = join(
    dirname(options.target),
    '.' + basename(options.target) + '.dsh-kube-' + process.pid + '-' + randomBytes(4).toString('hex') + '.tmp',
  )
  try {
    await writeFile(tmp, options.text, { encoding: 'utf8', mode: 0o600 })
    try { chmodSync(tmp, options.mode) } catch { /* best effort */ }
    renameSync(tmp, options.target)
  } catch (error) {
    try { await unlink(tmp) } catch { /* best effort */ }
    if (error instanceof KubeError) throw error
    throw new KubeError('E_PROFILE_WRITE_FAILED', 'could not replace the shell profile; the backup was kept')
  }
}
