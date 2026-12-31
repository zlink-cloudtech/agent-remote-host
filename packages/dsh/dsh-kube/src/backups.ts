/**
 * Per-cluster kubeconfig backups.
 *
 * A backup is a byte copy of the write target taken right before a context
 * switch, so an undo can put the exact original file back. Backups are
 * credentials: the directory is owner-only (0700), every file is owner-only
 * (0600), and the file name carries only a timestamp plus a content prefix.
 *
 * @module @zlink-cloudtech/dsh-kube/backups
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { open, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { KubeBackupInfo } from './protocol.ts'
import { dshHome } from './dsh-home.ts'
import { KubeError } from './store.ts'
import { readCurrentContextFromText } from './writer.ts'

/** Backups kept per cluster; older ones are pruned after a successful write. */
export const BACKUP_KEEP = 10

/** `<yyyyMMddTHHmmssSSS>-<sha8>.yaml`. */
const BACKUP_NAME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})-([0-9a-f]{8})\.yaml$/

/** Characters a backup file name's timestamp occupies (`yyyyMMddTHHmmssSSS`). */
const STAMP_LENGTH = 18

/** Bytes read from a backup to recover its `current-context` line. */
const HEADER_BYTES = 8192

/** The root directory holding every cluster's backups. */
export function kubeBackupsRoot(): string {
  return join(dshHome(), 'kube-backups')
}

/** Two-digit zero padding. */
function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** Format a timestamp the way a backup file name carries it (local time). */
function stampFor(when: Date): string {
  return pad(when.getFullYear(), 4)
    + pad(when.getMonth() + 1, 2)
    + pad(when.getDate(), 2)
    + 'T'
    + pad(when.getHours(), 2)
    + pad(when.getMinutes(), 2)
    + pad(when.getSeconds(), 2)
    + pad(when.getMilliseconds(), 3)
}

/** Parse the timestamp a backup file name carries back to milliseconds. */
function dateOfName(name: string): number | undefined {
  const match = BACKUP_NAME.exec(name)
  if (match === null) return undefined
  const [, year, month, day, hour, minute, second, millisecond] = match
  return new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    Number(millisecond),
  ).getTime()
}

/** Whether a file name is one of this module's backups. */
export function isBackupId(value: string): boolean {
  return BACKUP_NAME.test(value)
}

/** Assert a cluster id can be used as a directory name (no traversal). */
function assertClusterId(clusterId: string): void {
  if (clusterId === '' || clusterId === '.' || clusterId === '..' || /[\\/]/.test(clusterId) || clusterId.includes('\0')) {
    throw new KubeError('E_INVALID_INPUT', 'invalid cluster id')
  }
}

/**
 * The backup directory of one cluster.
 *
 * The store is intentionally per cluster: pruning one cluster must never
 * remove an undo point of another.
 */
export class BackupStore {
  /** Directory holding every cluster's backup directory. */
  readonly root: string

  /**
   * @param root - backup root override (defaults to `$DSH_HOME/kube-backups`).
   */
  constructor(root?: string) {
    this.root = root ?? kubeBackupsRoot()
  }

  /** The directory holding one cluster's backups. */
  dirFor(clusterId: string): string {
    assertClusterId(clusterId)
    return join(this.root, clusterId)
  }

  /**
   * Store one byte copy of the write target.
   * @param clusterId - owning cluster.
   * @param content - the exact file bytes.
   * @returns the new backup entry.
   */
  async createBackup(clusterId: string, content: Buffer): Promise<KubeBackupInfo> {
    const directory = this.dirFor(clusterId)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const sha8 = createHash('sha256').update(content).digest('hex').slice(0, 8)
    // Timestamps decide the newest-first order, so a backup never reuses a
    // stamp an existing one already carries (two switches in the same
    // millisecond would otherwise sort by digest instead of by age).
    let taken = new Set<string>()
    try {
      taken = new Set((await readdir(directory)).filter(isBackupId).map(name => name.slice(0, STAMP_LENGTH)))
    } catch {
      // A brand-new cluster directory simply has no stamps yet.
    }
    const start = Date.now()
    let name = ''
    let at = start
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      at = start + attempt
      const stamp = stampFor(new Date(at))
      if (taken.has(stamp)) continue
      const candidate = `${stamp}-${sha8}.yaml`
      if (existsSync(join(directory, candidate))) continue
      name = candidate
      break
    }
    if (name === '') throw new KubeError('E_APPLY_FAILED', 'could not allocate a backup file name')
    try {
      // `wx` refuses to clobber a backup an earlier attempt already wrote.
      await writeFile(join(directory, name), content, { mode: 0o600, flag: 'wx' })
    } catch {
      throw new KubeError('E_APPLY_FAILED', 'could not write the kubeconfig backup; check the plugin data directory permissions')
    }
    const currentContext = readCurrentContextFromText(content.subarray(0, HEADER_BYTES).toString('utf8'))
    return {
      id: name,
      at,
      bytes: content.length,
      ...(currentContext !== undefined ? { currentContext } : {}),
    }
  }

  /**
   * List the backups of one cluster, newest first.
   * @param clusterId - owning cluster.
   * @returns backup entries; empty when the cluster has no backup yet.
   */
  async listBackups(clusterId: string): Promise<KubeBackupInfo[]> {
    const directory = this.dirFor(clusterId)
    let names: string[]
    try {
      names = await readdir(directory)
    } catch {
      return []
    }
    const ids = names.filter(isBackupId).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    const backups: KubeBackupInfo[] = []
    for (const id of ids) {
      const path = join(directory, id)
      let bytes = 0
      try {
        const handle = await open(path, 'r')
        try {
          const stats = await handle.stat()
          bytes = stats.size
          const buffer = Buffer.alloc(Math.min(HEADER_BYTES, bytes))
          await handle.read(buffer, 0, buffer.length, 0)
          const currentContext = readCurrentContextFromText(buffer.toString('utf8'))
          backups.push({
            id,
            at: dateOfName(id) ?? 0,
            bytes,
            ...(currentContext !== undefined ? { currentContext } : {}),
          })
        } finally {
          await handle.close()
        }
      } catch {
        // A backup that disappeared mid-listing is simply not reported.
      }
    }
    return backups
  }

  /**
   * Keep the newest `keep` backups and remove the rest.
   * @param clusterId - owning cluster.
   * @param keep - how many to keep (default {@link BACKUP_KEEP}).
   * @returns how many files were removed.
   */
  async prune(clusterId: string, keep: number = BACKUP_KEEP): Promise<number> {
    const backups = await this.listBackups(clusterId)
    let removed = 0
    for (const backup of backups.slice(Math.max(0, keep))) {
      try {
        await unlink(join(this.dirFor(clusterId), backup.id))
        removed += 1
      } catch {
        // Best effort: a failed prune must not fail the switch that succeeded.
      }
    }
    return removed
  }

  /**
   * Read one backup's exact bytes.
   * @param clusterId - owning cluster.
   * @param backupId - backup file name, checked against the name whitelist.
   * @returns the stored bytes.
   * @throws KubeError E_INVALID_INPUT when the id is not a backup name.
   * @throws KubeError E_RESTORE_FAILED when the file cannot be read.
   */
  async readBackup(clusterId: string, backupId: string): Promise<Buffer> {
    if (!isBackupId(backupId)) throw new KubeError('E_INVALID_INPUT', `backup '${backupId}' is not a backup of this cluster`)
    const directory = this.dirFor(clusterId)
    const path = resolve(directory, backupId)
    if (!path.startsWith(resolve(directory) + sep)) {
      throw new KubeError('E_INVALID_INPUT', `backup '${backupId}' is not a backup of this cluster`)
    }
    try {
      return await readFile(path)
    } catch {
      throw new KubeError('E_RESTORE_FAILED', `backup '${backupId}' can no longer be read`)
    }
  }
}