/**
 * State-file tests: the plain-text active KUBECONFIG projection.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearState, readState, writeState } from '../src/state-file.ts'
import { KubeError } from '../src/store.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-state-'))
  dirs.push(dir)
  return dir
}

describe('state file', () => {
  it('writes the joined value atomically with 0600 and reads it back', () => {
    const dir = tempDir()
    const path = join(dir, 'dsh-kube.active')
    writeState(path, ['/a', '/b'])
    expect(readFileSync(path, 'utf8')).toBe('/a:/b\n')
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readState(path)).toBe('/a:/b')
    expect(readdirSync(dir)).toEqual(['dsh-kube.active'])
  })

  it('returns undefined when missing or empty, and clearState tolerates a missing file', () => {
    const dir = tempDir()
    const path = join(dir, 'state')
    expect(readState(path)).toBeUndefined()
    writeFileSync(path, '')
    expect(readState(path)).toBeUndefined()
    clearState(path)
    expect(existsSync(path)).toBe(false)
    clearState(path)
  })

  it('rejects an empty list or a path containing the delimiter or a line break', () => {
    const dir = tempDir()
    const path = join(dir, 'state')
    expect(() => writeState(path, [])).toThrow(KubeError)
    expect(() => writeState(path, ['/a:b'])).toThrow(KubeError)
    expect(() => writeState(path, ['/a\nb'])).toThrow(KubeError)
  })
})
