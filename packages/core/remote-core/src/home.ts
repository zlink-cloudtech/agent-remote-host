/**
 * Home-directory expansion for user-supplied paths.
 * @module @zlink-cloudtech/remote-core/home
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { join as posixJoin } from 'node:path/posix'

/**
 * Expand a leading `~` (`~`, `~/…`, or `~\\…`) against a home directory.
 *
 * Only the current user's home is expanded; `~user` forms are returned as
 * given. A POSIX-looking home joins with `/` so tests can pass one on any
 * platform.
 * @param path - the raw path.
 * @param home - home directory (defaults to the current user's).
 * @returns the expanded path, or `path` unchanged.
 */
export function expandHome(path: string, home: string = homedir()): string {
  const joinPath = home.startsWith('/') ? posixJoin : join
  if (path === '~') return home
  if (path.startsWith('~/') || path.startsWith('~\\')) return joinPath(home, path.slice(2))
  return path
}
