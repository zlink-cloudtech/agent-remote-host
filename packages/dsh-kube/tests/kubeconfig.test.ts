/**
 * kubeconfig merge tests: path expansion, directory scanning, real-path
 * deduplication, the KUBECONFIG environment and the read snapshot.
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildKubeconfigEnv,
  expandKubeconfigPath,
  mergeKubeconfigPaths,
  snapshotFiles,
  snapshotsMatch,
  writeTargetOf,
} from '../src/kubeconfig.ts'

const dirs: string[] = []

/** A fresh temporary directory owned by the test. */
function tempDir(prefix = 'dsh-kube-merge-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('expandKubeconfigPath', () => {
  it('trims and expands a leading tilde', () => {
    expect(expandKubeconfigPath('  ~/.kube/config  ', '/home/tester')).toBe('/home/tester/.kube/config')
    expect(expandKubeconfigPath('~', '/home/tester')).toBe('/home/tester')
    expect(expandKubeconfigPath('/etc/kubernetes/config', '/home/tester')).toBe('/etc/kubernetes/config')
    expect(expandKubeconfigPath('   ', '/home/tester')).toBe('')
  })
})

describe('mergeKubeconfigPaths', () => {
  it('resolves a tilde path against the given home', async () => {
    const home = tempDir('dsh-kube-home-')
    mkdirSync(join(home, '.kube'))
    writeFileSync(join(home, '.kube', 'config'), 'current-context: a\n', 'utf8')
    const merge = await mergeKubeconfigPaths([' ~/.kube/config '], home)
    expect(merge.files).toEqual([join(home, '.kube', 'config')])
    expect(merge.warnings).toEqual([])
  })

  it('expands directories to kubeconfig files in lexical order and skips other files', async () => {
    const dir = tempDir()
    for (const name of ['b.yaml', 'a.yml', 'd.kubeconfig', 'c.conf', 'README.md', 'notes.txt']) {
      writeFileSync(join(dir, name), 'current-context: x\n', 'utf8')
    }
    mkdirSync(join(dir, 'nested'))
    writeFileSync(join(dir, 'nested', 'ignored.yaml'), 'current-context: y\n', 'utf8')
    const merge = await mergeKubeconfigPaths([dir])
    expect(merge.files).toEqual([
      join(dir, 'a.yml'),
      join(dir, 'b.yaml'),
      join(dir, 'c.conf'),
      join(dir, 'd.kubeconfig'),
    ])
    expect(merge.warnings).toEqual([])
  })

  it('warns about missing paths and empty directories without losing the others', async () => {
    const dir = tempDir()
    const empty = join(dir, 'empty')
    mkdirSync(empty)
    const good = join(dir, 'good.yaml')
    writeFileSync(good, 'current-context: ok\n', 'utf8')
    const missing = join(dir, 'gone.yaml')
    const merge = await mergeKubeconfigPaths([missing, empty, good])
    expect(merge.files).toEqual([good])
    expect(merge.warnings.map(warning => warning.code)).toEqual(['missing-path', 'empty-dir'])
    expect(merge.warnings[0]!.path).toBe(missing)
    expect(merge.warnings[1]!.path).toBe(empty)
  })

  it('reports unreadable directories', async () => {
    const dir = tempDir()
    const locked = join(dir, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'a.yaml'), 'current-context: a\n', 'utf8')
    chmodSync(locked, 0o000)
    try {
      // Running as root ignores the mode, so the warning cannot be provoked.
      if (typeof process.getuid === 'function' && process.getuid() === 0) return
      const merge = await mergeKubeconfigPaths([locked])
      expect(merge.files).toEqual([])
      expect(merge.warnings.map(warning => warning.code)).toEqual(['unreadable'])
    } finally {
      chmodSync(locked, 0o700)
    }
  })

  it('deduplicates by real path and keeps the first occurrence', async () => {
    const dir = tempDir()
    const real = join(dir, 'real.yaml')
    writeFileSync(real, 'current-context: a\n', 'utf8')
    const link = join(dir, 'link.yaml')
    symlinkSync(real, link)
    const forward = await mergeKubeconfigPaths([real, link])
    expect(forward.files).toEqual([real])
    const reverse = await mergeKubeconfigPaths([link, real])
    expect(reverse.files).toEqual([link])
  })

  it('keeps the merge order and exposes the first file as the write target', async () => {
    const dir = tempDir()
    const first = join(dir, 'first.yaml')
    const second = join(dir, 'second.yaml')
    writeFileSync(first, 'current-context: a\n', 'utf8')
    writeFileSync(second, 'current-context: b\n', 'utf8')
    const merge = await mergeKubeconfigPaths([second, first])
    expect(merge.files).toEqual([second, first])
    expect(writeTargetOf(merge.files)).toBe(second)
    expect(writeTargetOf([])).toBeUndefined()
  })
})

describe('buildKubeconfigEnv', () => {
  it('joins the merged files with the platform path delimiter', () => {
    const files = ['/a/config', '/b/config']
    expect(buildKubeconfigEnv(files)).toEqual({ KUBECONFIG: files.join(delimiter) })
    expect(buildKubeconfigEnv([])).toEqual({ KUBECONFIG: '' })
  })
})

describe('snapshotFiles / snapshotsMatch', () => {
  it('records path, size, mtime and sha256', async () => {
    const dir = tempDir()
    const file = join(dir, 'config.yaml')
    const content = 'current-context: a\n'
    writeFileSync(file, content, 'utf8')
    const snapshots = await snapshotFiles([file])
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]!.path).toBe(file)
    expect(snapshots[0]!.size).toBe(Buffer.byteLength(content))
    expect(snapshots[0]!.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(snapshots[0]!.mtimeMs).toBeGreaterThan(0)
  })

  it('detects a changed file and a changed write target', async () => {
    const dir = tempDir()
    const file = join(dir, 'config.yaml')
    const other = join(dir, 'other.yaml')
    writeFileSync(file, 'current-context: a\n', 'utf8')
    writeFileSync(other, 'current-context: b\n', 'utf8')
    const before = await snapshotFiles([file, other])
    const expected = { writeTarget: file, files: before }
    expect(snapshotsMatch(expected, { writeTarget: file, files: await snapshotFiles([file, other]) })).toBe(true)
    expect(snapshotsMatch(undefined, expected)).toBe(false)
    expect(snapshotsMatch(expected, { writeTarget: other, files: before })).toBe(false)
    expect(snapshotsMatch(expected, { writeTarget: file, files: before.slice(0, 1) })).toBe(false)
    writeFileSync(file, 'current-context: changed\n', 'utf8')
    expect(snapshotsMatch(expected, { writeTarget: file, files: await snapshotFiles([file, other]) })).toBe(false)
    expect(snapshotsMatch({ writeTarget: file, files: [{ ...before[0]!, sha256: 'deadbeef' }, before[1]!] }, { writeTarget: file, files: before })).toBe(false)
  })

  it('rejects a file that disappeared', async () => {
    const dir = tempDir()
    const file = join(dir, 'config.yaml')
    writeFileSync(file, 'current-context: a\n', 'utf8')
    rmSync(file)
    await expect(snapshotFiles([file])).rejects.toThrow(/can no longer be read/)
  })
})