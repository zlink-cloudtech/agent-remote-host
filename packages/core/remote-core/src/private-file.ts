/**
 * Owner-only atomic file writes for files that may hold credentials.
 * @module @zlink-cloudtech/remote-core/private-file
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Replace `path` with `text` atomically and owner-only.
 *
 * A missing parent directory is created with mode 0700. The text goes to a
 * sibling temporary file created with mode 0600, which is then renamed over
 * the target, so readers never see a partial file and the 0600 mode carries
 * through the rename. On failure the temporary file is removed and the error
 * is rethrown; the previous target stays untouched.
 * @param path - absolute target path.
 * @param text - full UTF-8 file content.
 */
export function writePrivateFileAtomic(path: string, text: string): void {
  const directory = dirname(path)
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* best effort */ }
    throw error
  }
}
