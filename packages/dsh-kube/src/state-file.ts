/**
 * The `$DSH_HOME/dsh-kube.active` projection: the active merged KUBECONFIG
 * value as one plain-text line, read by the shell hook (never sourced) and by
 * the Host environment projection. The activation record in the store stays
 * the single source of truth; this file is rewritten on every activation.
 *
 * @module @zlink-cloudtech/dsh-kube/state-file
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { dshHome } from './dsh-home.ts'
import { assertExportableFiles } from './profile.ts'

/** File name of the active KUBECONFIG projection inside DSH_HOME. */
export const STATE_FILE_NAME = 'dsh-kube.active'

/** Default absolute path of the state file. */
export function stateFilePath(): string {
  return join(dshHome(), STATE_FILE_NAME)
}

/** Read the projected KUBECONFIG value; undefined when absent or empty. */
export function readState(path: string): string | undefined {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const value = text.endsWith('\n') ? text.slice(0, -1) : text
  return value === '' ? undefined : value
}

/** Atomically replace the state file with `files.join(delimiter)` (0600). */
export function writeState(path: string, files: readonly string[]): void {
  assertExportableFiles(files)
  const directory = dirname(path)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(tmp, files.join(delimiter) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* best effort */ }
    throw error
  }
}

/** Remove the state file; a missing file is not an error. */
export function clearState(path: string): void {
  try {
    unlinkSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}
