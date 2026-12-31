/**
 * Service-face tests: the `dshKube` contract is a path-free, credential-free
 * projection, and every member is a forward (including the one write).
 */

import { describe, expect, it } from 'vitest'
import type { KubeEngine } from '@zlink-cloudtech/kube-core'
import { createKubeService } from '../src/index.ts'
import { DSH_KUBE_API_VERSION, DSH_KUBE_SERVICE } from '../src/service.ts'

/** One cluster as the engine's list projection reports it (with panel fields). */
interface ClusterSummary {
  id: string
  name: string
  kubeconfigPaths: string[]
  description?: string
  createdAt: number
  updatedAt: number
  currentContext?: string
  contextCount?: number
  writeTarget?: string
  status?: { kind: 'ok' }
  active: boolean
}

/** A stub engine recording what the service face forwards. */
class StubEngine {
  readonly useCalls: Array<[string, string]> = []
  readonly readCalls: string[] = []

  constructor(
    private readonly clusters: ClusterSummary[],
    private readonly cached: Record<string, string[]> = {},
    private readonly switchResult: { previous?: string; current: string } = { current: 'next' },
  ) {}

  list(): ClusterSummary[] {
    return this.clusters
  }

  find(id: string): ClusterSummary | undefined {
    return this.clusters.find(cluster => cluster.id === id)
  }

  cachedContexts(id: string): string[] {
    return [...(this.cached[id] ?? [])]
  }

  async read(id: string): Promise<{ current?: string; contexts: Array<{ name: string; cluster: string; user: string }> }> {
    this.readCalls.push(id)
    const names = this.cached[id] ?? []
    return {
      ...(names[0] !== undefined ? { current: names[0] } : {}),
      contexts: names.map(name => ({ name, cluster: `c-${name}`, user: 'admin' })),
    }
  }

  async useContext(id: string, name: string): Promise<{ previous?: string; current: string }> {
    this.useCalls.push([id, name])
    return { ...this.switchResult, current: name }
  }
}

const engineOf = (stub: StubEngine): KubeEngine => stub as unknown as KubeEngine

const summary: ClusterSummary = {
  id: 'k-11111111',
  name: 'prod',
  kubeconfigPaths: ['/home/user/.kube/prod.yaml', '~/.kube/configs'],
  description: 'production',
  createdAt: 1,
  updatedAt: 2,
  currentContext: 'prod-sh',
  contextCount: 2,
  writeTarget: '/home/user/.kube/prod.yaml',
  status: { kind: 'ok' },
  active: true,
}

describe('contract constants', () => {
  it('publishes the agreed service name and version', () => {
    expect(DSH_KUBE_SERVICE).toBe('dshKube')
    expect(DSH_KUBE_API_VERSION).toBe(2)
  })
})

describe('clusters projection', () => {
  it('exposes only id, name, currentContext and contexts', () => {
    const stub = new StubEngine([summary], { 'k-11111111': ['prod-sh', 'prod-bj'] })
    const service = createKubeService(engineOf(stub))
    expect(service.apiVersion).toBe(DSH_KUBE_API_VERSION)
    expect(service.clusters.list()).toEqual([{
      id: 'k-11111111',
      name: 'prod',
      active: true,
      currentContext: 'prod-sh',
      contexts: ['prod-sh', 'prod-bj'],
    }])
    // The panel-only fields never cross the service boundary.
    const serialized = JSON.stringify(service.clusters.list())
    for (const forbidden of ['kubeconfig', 'kubeconfigPaths', 'writeTarget', 'path', 'profile', 'export', 'description', 'createdAt', 'status']) {
      expect(serialized, forbidden).not.toContain(forbidden)
    }
  })

  it('omits currentContext when the kubeconfig declares none', () => {
    const { currentContext: _currentContext, ...withoutContext } = summary
    const service = createKubeService(engineOf(new StubEngine([withoutContext], {})))
    const [cluster] = service.clusters.list()
    expect(cluster).toEqual({ id: 'k-11111111', name: 'prod', active: true, contexts: [] })
    expect('currentContext' in cluster).toBe(false)
    expect('contexts' in cluster).toBe(true)
  })

  it('finds by id and reports undefined for an unregistered one', () => {
    const service = createKubeService(engineOf(new StubEngine([summary], { 'k-11111111': ['prod-sh'] })))
    expect(service.clusters.find('k-11111111')).toEqual({
      id: 'k-11111111',
      name: 'prod',
      active: true,
      currentContext: 'prod-sh',
      contexts: ['prod-sh'],
    })
    expect(service.clusters.find('k-deadbeef')).toBeUndefined()
  })
})

describe('contexts / useContext', () => {
  it('reads context names through the engine', async () => {
    const stub = new StubEngine([summary], { 'k-11111111': ['prod-sh', 'prod-bj'] })
    const service = createKubeService(engineOf(stub))
    await expect(service.contexts('k-11111111')).resolves.toEqual(['prod-sh', 'prod-bj'])
    expect(stub.readCalls).toEqual(['k-11111111'])
    // Names only — never rows, files or the write target.
    const names = await service.contexts('k-11111111')
    expect(JSON.stringify(names)).not.toContain('cluster')
    expect(JSON.stringify(names)).not.toContain('.yaml')
  })

  it('forwards the switch (a write) and reports previous/current', async () => {
    const stub = new StubEngine([summary], {}, { previous: 'prod-sh', current: 'prod-bj' })
    const service = createKubeService(engineOf(stub))
    await expect(service.useContext('k-11111111', 'prod-bj')).resolves.toEqual({ previous: 'prod-sh', current: 'prod-bj' })
    expect(stub.useCalls).toEqual([['k-11111111', 'prod-bj']])
  })
})

describe('no secrets on the face', () => {
  it('never exposes a kubeconfig path, write target or credential field', async () => {
    const stub = new StubEngine([summary], { 'k-11111111': ['prod-sh'] })
    const service = createKubeService(engineOf(stub))
    const payload = JSON.stringify({
      list: service.clusters.list(),
      found: service.clusters.find('k-11111111'),
      contexts: await service.contexts('k-11111111'),
    })
    for (const forbidden of [
      '/home/user',
      '.kube',
      'kubeconfig',
      'token',
      'certificate-authority',
      'client-key',
      'exec',
      'writeTarget',
    ]) {
      expect(payload, forbidden).not.toContain(forbidden)
    }
  })
})
