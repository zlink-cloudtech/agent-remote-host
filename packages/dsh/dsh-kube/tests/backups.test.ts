/**
 * Backup store tests: naming, permissions, newest-first listing, pruning and
 * the file-name whitelist that keeps a restore inside its cluster directory.
 */

import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupStore, isBackupId } from '../src/backups.ts'
import { KubeError } from '../src/store.ts'

const dirs: string[] = []

/** A backup store rooted in a fresh temporary directory. */
function makeBackups(): { backups: BackupStore; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-kube-backups-'))
  dirs.push(root)
  return { backups: new BackupStore(join(root, 'backups')), root: join(root, 'backups') }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const CONTENT = Buffer.from('apiVersion: v1\ncurrent-context: prod\nkind: Config\n', 'utf8')

describe('createBackup', () => {
  it('writes an owner-only snapshot with a timestamp + digest name', async () => {
    const { backups, root } = makeBackups()
    const info = await backups.createBackup('k-1234abcd', CONTENT)
    expect(info.id).toMatch(/^\d{8}T\d{6}\d{3}-[0-9a-f]{8}\.yaml$/)
    expect(isBackupId(info.id)).toBe(true)
    expect(info.currentContext).toBe('prod')
    expect(info.bytes).toBe(CONTENT.length)
    expect(info.at).toBeGreaterThan(0)
    const dir = join(root, 'k-1234abcd')
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, info.id)).mode & 0o777).toBe(0o600)
    expect(readdirSync(dir)).toEqual([info.id])
  })

  it('never overwrites an existing backup with the same content', async () => {
    const { backups } = makeBackups()
    const first = await backups.createBackup('k-1234abcd', CONTENT)
    const second = await backups.createBackup('k-1234abcd', CONTENT)
    expect(second.id).not.toBe(first.id)
    expect(await backups.listBackups('k-1234abcd')).toHaveLength(2)
  })

  it('rejects a cluster id that could escape the backup root', async () => {
    const { backups } = makeBackups()
    await expect(backups.createBackup('../escape', CONTENT)).rejects.toBeInstanceOf(KubeError)
    await expect(backups.createBackup('', CONTENT)).rejects.toBeInstanceOf(KubeError)
  })
})

describe('listBackups', () => {
  it('lists newest first and reports each declared context', async () => {
    const { backups } = makeBackups()
    const older = await backups.createBackup('k-1234abcd', Buffer.from('current-context: staging\n', 'utf8'))
    const newer = await backups.createBackup('k-1234abcd', Buffer.from('apiVersion: v1\n', 'utf8'))
    const listed = await backups.listBackups('k-1234abcd')
    expect(listed.map(entry => entry.id)).toEqual([newer.id, older.id])
    expect(listed[0]!.currentContext).toBeUndefined()
    expect(listed[1]!.currentContext).toBe('staging')
    expect(listed[1]!.bytes).toBe(Buffer.byteLength('current-context: staging\n'))
    expect(listed[0]!.at).toBeGreaterThanOrEqual(listed[1]!.at)
  })

  it('ignores foreign files and a missing directory', async () => {
    const { backups, root } = makeBackups()
    expect(await backups.listBackups('k-1234abcd')).toEqual([])
    const dir = join(root, 'k-1234abcd')
    await backups.createBackup('k-1234abcd', CONTENT)
    writeFileSync(join(dir, 'README.md'), 'not a backup', 'utf8')
    writeFileSync(join(dir, '20260101T000000000-deadbeef.yaml.bak'), 'no', 'utf8')
    expect(await backups.listBackups('k-1234abcd')).toHaveLength(1)
  })
})

describe('prune', () => {
  it('keeps the newest backups and removes the rest', async () => {
    const { backups } = makeBackups()
    const ids: string[] = []
    for (let index = 0; index < 12; index += 1) {
      ids.push((await backups.createBackup('k-1234abcd', Buffer.from(`current-context: c${index}\n`, 'utf8'))).id)
    }
    expect(await backups.listBackups('k-1234abcd')).toHaveLength(12)
    expect(await backups.prune('k-1234abcd', 10)).toBe(2)
    const remaining = await backups.listBackups('k-1234abcd')
    expect(remaining).toHaveLength(10)
    expect(remaining.map(entry => entry.id)).toEqual(ids.slice(2).reverse())
  })

  it('keeps everything while the count is under the limit', async () => {
    const { backups } = makeBackups()
    await backups.createBackup('k-1234abcd', CONTENT)
    expect(await backups.prune('k-1234abcd', 10)).toBe(0)
  })
})

describe('readBackup', () => {
  it('returns the exact bytes of a listed backup', async () => {
    const { backups } = makeBackups()
    const info = await backups.createBackup('k-1234abcd', CONTENT)
    expect(await backups.readBackup('k-1234abcd', info.id)).toEqual(CONTENT)
  })

  it('rejects any name outside the whitelist (path traversal)', async () => {
    const { backups } = makeBackups()
    const info = await backups.createBackup('k-1234abcd', CONTENT)
    for (const bad of ['../k-1234abcd/' + info.id, '/etc/passwd', 'not-a-backup.yaml', info.id + '/../../x', '..']) {
      const error = await backups.readBackup('k-1234abcd', bad).catch(caught => caught)
      expect(error).toBeInstanceOf(KubeError)
      expect((error as KubeError).code).toBe('E_INVALID_INPUT')
    }
  })

  it('reports a backup that disappeared', async () => {
    const { backups } = makeBackups()
    const info = await backups.createBackup('k-1234abcd', CONTENT)
    const dir = backups.dirFor('k-1234abcd')
    rmSync(join(dir, info.id))
    const error = await backups.readBackup('k-1234abcd', info.id).catch(caught => caught)
    expect((error as KubeError).code).toBe('E_RESTORE_FAILED')
  })
})