/**
 * Faithful writer tests: the pure line rewrite (bytes, CRLF, comments,
 * duplicate keys) and the staged, kubectl-validated write.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readCurrentContextFromText, rewriteCurrentContext, writeCurrentContext } from '../src/writer.ts'
import { KubeError } from '../src/store.ts'
import { makeFakeKubectl } from './helpers/fake-kubectl.ts'

const dirs: string[] = []

/** A fresh temporary directory owned by the test. */
function tempDir(prefix = 'dsh-kube-writer-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Error code of a thrown KubeError (fails the assertion otherwise). */
function codeOf(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(KubeError)
    return (error as KubeError).code
  }
  throw new Error('expected the call to throw')
}

describe('rewriteCurrentContext', () => {
  it('replaces only the current-context line and keeps the trailing comment', () => {
    const original = [
      '# hand written kubeconfig',
      'apiVersion: v1',
      'kind: Config',
      'current-context: old   # keep me',
      'clusters: []',
      '',
    ].join('\n')
    const next = rewriteCurrentContext(original, 'prod-shanghai')
    expect(next).toBe([
      '# hand written kubeconfig',
      'apiVersion: v1',
      'kind: Config',
      'current-context: prod-shanghai   # keep me',
      'clusters: []',
      '',
    ].join('\n'))
    // Everything outside the rewritten line is byte-identical.
    const changed = next.split('\n')
    const before = original.split('\n')
    expect(changed.filter((line, index) => line !== before[index])).toHaveLength(1)
  })

  it('keeps CRLF line endings', () => {
    const original = 'apiVersion: v1\r\nkind: Config\r\ncurrent-context: old\r\n'
    expect(rewriteCurrentContext(original, 'next')).toBe('apiVersion: v1\r\nkind: Config\r\ncurrent-context: next\r\n')
    expect(rewriteCurrentContext(original, 'next').includes('\n') && rewriteCurrentContext(original, 'next').replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('appends the key when it is absent, after a final newline', () => {
    expect(rewriteCurrentContext('apiVersion: v1\nkind: Config', 'next'))
      .toBe('apiVersion: v1\nkind: Config\ncurrent-context: next\n')
    expect(rewriteCurrentContext('apiVersion: v1\n', 'next'))
      .toBe('apiVersion: v1\ncurrent-context: next\n')
    expect(rewriteCurrentContext('', 'next')).toBe('current-context: next\n')
    // A CRLF file gets a CRLF append, not a lone LF.
    expect(rewriteCurrentContext('apiVersion: v1\r\n', 'next')).toBe('apiVersion: v1\r\ncurrent-context: next\r\n')
  })

  it('refuses a file that declares the key twice', () => {
    const original = 'current-context: a\nkind: Config\ncurrent-context: b\n'
    expect(codeOf(() => rewriteCurrentContext(original, 'c'))).toBe('E_AMBIGUOUS')
  })

  it('quotes a value that is not a safe plain scalar', () => {
    expect(rewriteCurrentContext('current-context: old\n', 'a b')).toBe('current-context: "a b"\n')
    expect(rewriteCurrentContext('current-context: old\n', 'a: b')).toBe('current-context: "a: b"\n')
    expect(rewriteCurrentContext('current-context: old\n', 'gke_prod-1.a@b+c/d')).toBe('current-context: gke_prod-1.a@b+c/d\n')
  })

  it('treats a hash inside the value as part of the value', () => {
    expect(rewriteCurrentContext('current-context: a#b\n', 'c')).toBe('current-context: c\n')
    expect(rewriteCurrentContext('current-context: a # real comment\n', 'c')).toBe('current-context: c # real comment\n')
  })

  it('rejects a blank context name', () => {
    expect(codeOf(() => rewriteCurrentContext('current-context: a\n', '   '))).toBe('E_INVALID_INPUT')
  })
})

describe('readCurrentContextFromText', () => {
  it('reads plain, quoted, commented and empty declarations', () => {
    expect(readCurrentContextFromText('current-context: prod\n')).toBe('prod')
    expect(readCurrentContextFromText('current-context: prod # note\n')).toBe('prod')
    expect(readCurrentContextFromText('current-context: "my ctx"\n')).toBe('my ctx')
    expect(readCurrentContextFromText("current-context: 'my ctx'\n")).toBe('my ctx')
    expect(readCurrentContextFromText('current-context:\n')).toBeUndefined()
    expect(readCurrentContextFromText('apiVersion: v1\n')).toBeUndefined()
    expect(readCurrentContextFromText('')).toBeUndefined()
  })

  it('ignores an indented key that is not top-level', () => {
    expect(readCurrentContextFromText('clusters:\n  current-context: nested\n')).toBeUndefined()
  })
})

describe('writeCurrentContext', () => {
  it('stages, validates and replaces the file', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const file = join(dir, 'config')
    writeFileSync(file, 'apiVersion: v1\ncurrent-context: old\nclusters: []\n', { encoding: 'utf8', mode: 0o600 })
    const result = await writeCurrentContext({ file, context: 'next', bin: fake.bin })
    expect(result).toEqual({ previous: 'old', changed: true })
    expect(readFileSync(file, 'utf8')).toBe('apiVersion: v1\ncurrent-context: next\nclusters: []\n')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    // The temporary file never survives a successful write.
    expect(readdirSync(dir).filter(name => name.includes('.dsh-kube-'))).toEqual([])
    // Both validation calls ran against the staged file, not the target.
    const calls = fake.invocations()
    expect(calls.some(line => line.includes('config current-context --kubeconfig'))).toBe(true)
    expect(calls.some(line => line.includes('config view --kubeconfig') && line.includes('-o json'))).toBe(true)
    expect(calls.every(line => !line.includes(file))).toBe(true)
  })

  it('does nothing when the file already declares the target', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const file = join(dir, 'config')
    const original = 'current-context: next\n'
    writeFileSync(file, original, 'utf8')
    const result = await writeCurrentContext({ file, context: 'next', bin: fake.bin })
    expect(result).toEqual({ previous: 'next', changed: false })
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(fake.invocations()).toEqual([])
  })

  it('appends when the file has no current-context', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const file = join(dir, 'config')
    writeFileSync(file, 'apiVersion: v1\nkind: Config\n', 'utf8')
    const result = await writeCurrentContext({ file, context: 'first', bin: fake.bin })
    expect(result.changed).toBe(true)
    expect(result.previous).toBeUndefined()
    expect(readFileSync(file, 'utf8')).toBe('apiVersion: v1\nkind: Config\ncurrent-context: first\n')
  })

  it('leaves the target untouched when kubectl validation fails', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    fake.fail(1, 'error: error loading config file: not a kubeconfig')
    const file = join(dir, 'config')
    const original = 'apiVersion: v1\ncurrent-context: old\n'
    writeFileSync(file, original, 'utf8')
    const error = await writeCurrentContext({ file, context: 'next', bin: fake.bin }).catch(caught => caught)
    expect(error).toBeInstanceOf(KubeError)
    expect((error as KubeError).code).toBe('E_APPLY_FAILED')
    expect((error as Error).message).toContain('not a kubeconfig')
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(readdirSync(dir).filter(name => name.includes('.dsh-kube-'))).toEqual([])
  })

  it('refuses an ambiguous file without touching it', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const file = join(dir, 'config')
    const original = 'current-context: a\ncurrent-context: b\n'
    writeFileSync(file, original, 'utf8')
    const error = await writeCurrentContext({ file, context: 'c', bin: fake.bin }).catch(caught => caught)
    expect((error as KubeError).code).toBe('E_AMBIGUOUS')
    expect(readFileSync(file, 'utf8')).toBe(original)
  })

  it('reports a missing write target', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const error = await writeCurrentContext({ file: join(dir, 'gone'), context: 'x', bin: fake.bin }).catch(caught => caught)
    expect((error as KubeError).code).toBe('E_APPLY_FAILED')
  })

  it('refuses a read-only write target', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    const file = join(dir, 'config')
    writeFileSync(file, 'current-context: old\n', 'utf8')
    mkdirSync(join(dir, 'keep'))
    chmodSync(file, 0o400)
    try {
      if (typeof process.getuid === 'function' && process.getuid() === 0) return
      const error = await writeCurrentContext({ file, context: 'next', bin: fake.bin }).catch(caught => caught)
      expect((error as KubeError).code).toBe('E_APPLY_FAILED')
      expect((error as Error).message).toMatch(/read-only/)
    } finally {
      chmodSync(file, 0o600)
    }
  })
})