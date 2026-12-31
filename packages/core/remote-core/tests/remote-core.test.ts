import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { expandHome, writePrivateFileAtomic } from '../src/index.ts'

describe('expandHome', () => {
  it('expands ~ and ~/ against the given home and leaves other paths alone', () => {
    expect(expandHome('~', '/home/u')).toBe('/home/u')
    expect(expandHome('~/a/b', '/home/u')).toBe('/home/u/a/b')
    expect(expandHome('~\\a', '/home/u')).toBe('/home/u/a')
    expect(expandHome('~other/x', '/home/u')).toBe('~other/x')
    expect(expandHome('/abs/x', '/home/u')).toBe('/abs/x')
    expect(expandHome('rel/x', '/home/u')).toBe('rel/x')
  })
})

describe('writePrivateFileAtomic', () => {
  it('creates a 0700 directory and a 0600 file with exactly the given text', () => {
    const root = mkdtempSync(join(tmpdir(), 'remote-core-'))
    const target = join(root, 'nested', 'data.json')
    writePrivateFileAtomic(target, '{"a":1}\n')
    expect(readFileSync(target, 'utf8')).toBe('{"a":1}\n')
    if (process.platform !== 'win32') {
      expect(statSync(target).mode & 0o777).toBe(0o600)
      expect(statSync(join(root, 'nested')).mode & 0o777).toBe(0o700)
    }
    expect(readdirSync(join(root, 'nested'))).toEqual(['data.json'])
  })

  it('replaces an existing file and leaves no temporary file behind', () => {
    const root = mkdtempSync(join(tmpdir(), 'remote-core-'))
    const target = join(root, 'data.txt')
    writeFileSync(target, 'old')
    writePrivateFileAtomic(target, 'new')
    expect(readFileSync(target, 'utf8')).toBe('new')
    expect(readdirSync(root)).toEqual(['data.txt'])
  })

  it('keeps the old file and cleans up when the rename fails', () => {
    const root = mkdtempSync(join(tmpdir(), 'remote-core-'))
    const target = join(root, 'is-a-dir')
    mkdirSync(target)
    writeFileSync(join(target, 'keep'), 'x')
    expect(() => writePrivateFileAtomic(target, 'text')).toThrow()
    expect(readdirSync(root)).toEqual(['is-a-dir'])
    expect(readFileSync(join(target, 'keep'), 'utf8')).toBe('x')
  })
})
