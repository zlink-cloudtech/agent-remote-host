/**
 * ClusterStore unit tests: CRUD, validation, permissions, atomic file handling
 * and the two rules that protect user data (a corrupt file is never rebuilt,
 * a newer format version is never overwritten).
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ClusterStore, KubeError, MAX_KUBECONFIG_PATHS } from '../src/store.ts'

const dirs: string[] = []

/** A store rooted in a fresh temporary directory (with a nested data dir). */
function makeStore(): { store: ClusterStore; dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-store-'))
  dirs.push(dir)
  const path = join(dir, 'nested', 'dsh-kube.json')
  return { store: new ClusterStore(path), dir, path }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const basePayload = {
  name: 'prod-shanghai',
  kubeconfigPaths: ['~/.kube/config'],
  description: 'production',
}

describe('create / list / find', () => {
  it('stores a cluster with a generated id and owner-only permissions', () => {
    const { store, path } = makeStore()
    expect(store.list()).toEqual([])
    const created = store.create(basePayload)
    expect(created.id).toMatch(/^k-[0-9a-f]{8}$/)
    expect(created.name).toBe('prod-shanghai')
    expect(created.kubeconfigPaths).toEqual(['~/.kube/config'])
    expect(created.createdAt).toBeGreaterThan(0)
    expect(created.updatedAt).toBe(created.createdAt)
    // Directory 0700, file 0600 (the store is user data).
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(store.list()).toHaveLength(1)
    expect(store.find(created.id)?.name).toBe('prod-shanghai')
    expect(store.find('k-00000000')).toBeUndefined()
    expect(store.findByName(' PROD-shanghai ')?.id).toBe(created.id)
  })

  it('keeps every unknown field the file carries', () => {
    const { store, path } = makeStore()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({
      version: 1,
      futureTopLevel: { keep: true },
      clusters: [{
        id: 'k-11111111',
        name: 'legacy',
        kubeconfigPaths: ['/tmp/a.yaml'],
        createdAt: 1,
        updatedAt: 1,
        vendorField: 'keep-me',
      }],
    }), 'utf8')
    store.update('k-11111111', { name: 'renamed' })
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    expect(raw.futureTopLevel).toEqual({ keep: true })
    const row = (raw.clusters as Array<Record<string, unknown>>)[0]!
    expect(row.vendorField).toBe('keep-me')
    expect(row.name).toBe('renamed')
  })
})

describe('name rules', () => {
  it('rejects blank, over-long and duplicate names', () => {
    const { store } = makeStore()
    expect(() => store.create({ name: '   ', kubeconfigPaths: ['/a'] })).toThrow(KubeError)
    expect(() => store.create({ name: 'x'.repeat(65), kubeconfigPaths: ['/a'] })).toThrow(/1-64/)
    expect(() => store.create({ name: 'x'.repeat(64), kubeconfigPaths: ['/a'] })).not.toThrow()
    const created = store.create({ name: 'Prod', kubeconfigPaths: ['/a'] })
    expect(created.name).toBe('Prod')
    // Whitespace is trimmed and case does not distinguish two clusters.
    expect(() => store.create({ name: '  prod ', kubeconfigPaths: ['/b'] })).toThrow(/already exists/)
    const duplicate = (() => { try { store.create({ name: 'PROD', kubeconfigPaths: ['/b'] }) } catch (error) { return error } })()
    expect(duplicate).toBeInstanceOf(KubeError)
    expect((duplicate as KubeError).code).toBe('E_INVALID_NAME')
  })

  it('allows the same name on a different entry and on itself when renamed', () => {
    const { store } = makeStore()
    const first = store.create({ name: 'prod', kubeconfigPaths: ['/a'] })
    const second = store.create({ name: 'staging', kubeconfigPaths: ['/b'] })
    expect(store.update(second.id, { name: 'staging' }).name).toBe('staging')
    expect(() => store.update(second.id, { name: 'prod' })).toThrow(/already exists/)
    expect(store.update(first.id, { name: 'Prod ' }).name).toBe('Prod')
  })

  it('counts characters, not bytes', () => {
    const { store } = makeStore()
    expect(() => store.create({ name: '生'.repeat(64), kubeconfigPaths: ['/a'] })).not.toThrow()
    expect(() => store.create({ name: '生'.repeat(65), kubeconfigPaths: ['/b'] })).toThrow(/1-64/)
  })
})

describe('path rules', () => {
  it('trims entries, drops blanks and enforces 1-8 paths', () => {
    const { store } = makeStore()
    const created = store.create({ name: 'a', kubeconfigPaths: [' /a.yaml ', '   ', '/b.yaml'] })
    expect(created.kubeconfigPaths).toEqual(['/a.yaml', '/b.yaml'])
    expect(() => store.create({ name: 'b', kubeconfigPaths: [] })).toThrow(/at least one/)
    expect(() => store.create({ name: 'c', kubeconfigPaths: ['   '] })).toThrow(/at least one/)
    const tooMany = Array.from({ length: MAX_KUBECONFIG_PATHS + 1 }, (_, index) => `/c${index}.yaml`)
    const error = (() => { try { store.create({ name: 'd', kubeconfigPaths: tooMany }) } catch (caught) { return caught } })()
    expect(error).toBeInstanceOf(KubeError)
    expect((error as KubeError).code).toBe('E_INVALID_INPUT')
    expect(() => store.create({ name: 'e', kubeconfigPaths: ['/a', 42] as unknown as string[] })).toThrow(/array of strings/)
  })
})

describe('update / delete / replace', () => {
  it('updates only the fields that are present', () => {
    const { store } = makeStore()
    const created = store.create(basePayload)
    const renamed = store.update(created.id, { name: 'prod-2' })
    expect(renamed.name).toBe('prod-2')
    expect(renamed.kubeconfigPaths).toEqual(created.kubeconfigPaths)
    expect(renamed.description).toBe('production')
    expect(renamed.createdAt).toBe(created.createdAt)
    expect(renamed.updatedAt).toBeGreaterThanOrEqual(created.updatedAt)
    const patched = store.update(created.id, { kubeconfigPaths: ['/only.yaml'], description: '' })
    expect(patched.kubeconfigPaths).toEqual(['/only.yaml'])
    expect(patched.description).toBeUndefined()
  })

  it('rejects updates to unknown ids', () => {
    const { store } = makeStore()
    const error = (() => { try { store.update('k-deadbeef', { name: 'x' }) } catch (caught) { return caught } })()
    expect((error as KubeError).code).toBe('E_CLUSTER_REMOVED')
  })

  it('deletes only the registration', () => {
    const { store } = makeStore()
    const keep = store.create({ name: 'keep', kubeconfigPaths: ['/keep'] })
    const drop = store.create({ name: 'drop', kubeconfigPaths: ['/drop'] })
    store.delete(drop.id)
    expect(store.list().map(entry => entry.id)).toEqual([keep.id])
    expect(() => store.delete(drop.id)).toThrow(KubeError)
  })

  it('replaces the whole list and keeps unknown fields of retained ids', () => {
    const { store, path } = makeStore()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({
      version: 1,
      clusters: [{ id: 'k-1a2b3c4d', name: 'one', kubeconfigPaths: ['/a'], createdAt: 5, updatedAt: 5, extra: 'kept' }],
    }), 'utf8')
    const replaced = store.replace([
      { id: 'k-1a2b3c4d', name: 'one-renamed', kubeconfigPaths: ['/a', '/b'], createdAt: 5, updatedAt: 6 },
      { id: 'k-def67890', name: 'two', kubeconfigPaths: ['/c'], createdAt: 7, updatedAt: 7 },
    ])
    expect(replaced.map(entry => entry.name)).toEqual(['one-renamed', 'two'])
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { clusters: Array<Record<string, unknown>> }
    expect(raw.clusters[0]!.extra).toBe('kept')
    expect(() => store.replace([
      { id: 'k-1', name: 'same', kubeconfigPaths: ['/a'], createdAt: 1, updatedAt: 1 },
      { id: 'k-2', name: 'SAME', kubeconfigPaths: ['/b'], createdAt: 1, updatedAt: 1 },
    ])).toThrow(/already exists/)
  })
})

describe('activation', () => {
  it('persists one activation, preserves unknown fields and clears it', () => {
    const { store, path } = makeStore()
    const cluster = store.create(basePayload)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    raw.custom = { keep: true }
    writeFileSync(path, JSON.stringify(raw, null, 2) + '\n')
    store.setActivation({
      clusterId: cluster.id,
      effector: 'shell-profile',
      files: ['/tmp/config'],
      profilePath: '/tmp/.zshrc',
      shell: 'zsh',
      activatedAt: 42,
    })
    expect(store.activation()).toMatchObject({ clusterId: cluster.id, effector: 'shell-profile', files: ['/tmp/config'] })
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    expect(saved.custom).toEqual({ keep: true })
    expect((saved.activation as Record<string, unknown>).profilePath).toBe('/tmp/.zshrc')
    store.clearActivation()
    expect(store.activation()).toBeUndefined()
    expect((JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>).activation).toBeUndefined()
  })

  it('refuses to delete or re-path the active cluster but allows a rename', () => {
    const { store } = makeStore()
    const first = store.create({ name: 'one', kubeconfigPaths: ['/a'] })
    store.create({ name: 'two', kubeconfigPaths: ['/b'] })
    store.setActivation({ clusterId: first.id, effector: 'manual', files: ['/a'], activatedAt: 1 })
    expect(() => store.delete(first.id)).toThrow(KubeError)
    expect(() => store.update(first.id, { kubeconfigPaths: ['/c'] })).toThrow(KubeError)
    expect(() => store.update(first.id, { name: 'one-renamed' })).not.toThrow()
    expect(() => store.update(first.id, { kubeconfigPaths: ['/a'] })).not.toThrow()
    store.clearActivation()
    expect(() => store.delete(first.id)).not.toThrow()
  })

  it('reports a malformed activation record instead of guessing', () => {
    const { store, path } = makeStore()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({
      version: 1,
      clusters: [{ id: 'k-1', name: 'one', kubeconfigPaths: ['/a'], createdAt: 1, updatedAt: 1 }],
      activation: { clusterId: 'k-1', effector: 'shell-profile', files: ['/a'], activatedAt: 1 },
    }))
    expect(() => store.activation()).toThrow(/profilePath/)
  })
})

describe('file discipline', () => {
  it('reports a corrupt store verbatim and never rebuilds it', () => {
    const { store, path } = makeStore()
    mkdirSync(dirname(path), { recursive: true })
    const corrupt = '{ "version": 1, "clusters": ['
    writeFileSync(path, corrupt, 'utf8')
    expect(() => store.list()).toThrow()
    expect(readFileSync(path, 'utf8')).toBe(corrupt)
    expect(() => store.create(basePayload)).toThrow()
    expect(readFileSync(path, 'utf8')).toBe(corrupt)
  })

  it('refuses to write over a newer format version', () => {
    const { store, path } = makeStore()
    mkdirSync(dirname(path), { recursive: true })
    const newer = JSON.stringify({ version: 2, clusters: [] })
    writeFileSync(path, newer, 'utf8')
    expect(store.list()).toEqual([])
    const error = (() => { try { store.create(basePayload) } catch (caught) { return caught } })()
    expect(error).toBeInstanceOf(KubeError)
    expect((error as Error).message).toMatch(/newer than/)
    expect(readFileSync(path, 'utf8')).toBe(newer)
  })

  it('writes atomically through a temporary file', () => {
    const { store, path, dir } = makeStore()
    store.create(basePayload)
    expect(readFileSync(path, 'utf8')).toContain('prod-shanghai')
    const leftovers = readdirLeftovers(dir)
    expect(leftovers).toEqual([])
  })
})

/** Every leftover temporary file under a directory (recursively). */
function readdirLeftovers(dir: string): string[] {
  const found: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.includes('.tmp-')) found.push(path)
    }
  }
  walk(dir)
  return found
}
