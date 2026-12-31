/**
 * The active-KUBECONFIG state file (the DSH plugin keeps it at
 * `$DSH_HOME/dsh-kube.active`): the active merged KUBECONFIG
 * value as one plain-text line, read by the shell hook (never sourced) and by
 * the Host environment projection. The activation record in the store stays
 * the single source of truth; this file is rewritten on every activation.
 *
 * @module @zlink-cloudtech/kube-core/state-file
 */
import { readFileSync, unlinkSync } from 'node:fs'
import { delimiter } from 'node:path'
import { writePrivateFileAtomic } from '@zlink-cloudtech/remote-core'
import { assertExportableFiles } from './profile.ts'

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
  writePrivateFileAtomic(path, files.join(delimiter) + '\n')
}

/** Remove the state file; a missing file is not an error. */
export function clearState(path: string): void {
  try {
    unlinkSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}