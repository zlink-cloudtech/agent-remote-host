/**
 * Tool tests: construction, the read-only contract, the path-free projection
 * and the GUI guidance for an unregistered cluster.
 */

import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { KubeEngine } from '@zlink-cloudtech/kube-core'
import { kubeListContextsTool, renderClusters } from '../src/tools.ts'

/** One cluster as the list projection reports it. */
interface ClusterSummary {
  id: string
  name: string
  kubeconfigPaths: string[]
  createdAt: number
  updatedAt: number
  currentContext?: string
  contextCount?: number
  writeTarget?: string
  status?: { kind: 'ok' }
  active: boolean
}

/** The read result the stub hands back. */
interface ReadResult {
  active: boolean
  current?: string
  contexts: Array<{ name: string; cluster: string; user: string }>
  writeTarget: string
  warnings: unknown[]
}

/** A stub engine exposing only what the tool may use. */
class StubEngine {
  readonly applyCalls: string[] = []
  constructor(
    private readonly clusters: ClusterSummary[],
    private readonly contexts: Record<string, string[]> = {},
  ) {}

  readonly store = {
    findByName: (name: string): ClusterSummary | undefined =>
      this.clusters.find(cluster => cluster.name.toLowerCase() === name.trim().toLowerCase()),
  }

  list(): ClusterSummary[] {
    return this.clusters
  }

  find(id: string): ClusterSummary | undefined {
    return this.clusters.find(cluster => cluster.id === id)
  }

  cachedContexts(id: string): string[] {
    return [...(this.contexts[id] ?? [])]
  }

  async read(id: string): Promise<ReadResult> {
    const names = this.contexts[id] ?? []
    const active = this.find(id)?.active ?? false
    if (names.length === 0) throw new Error('unreadable')
    return {
      active,
      current: names[0],
      contexts: names.map(name => ({ name, cluster: `c-${name}`, user: 'u' })),
      writeTarget: '/home/user/.kube/config',
      warnings: [],
    }
  }

  async apply(id: string): Promise<never> {
    this.applyCalls.push(id)
    throw new Error('kube_list_contexts must never write')
  }

  async restore(): Promise<never> {
    throw new Error('kube_list_contexts must never write')
  }
}

const engineOf = (stub: StubEngine): KubeEngine => stub as unknown as KubeEngine

/** ToolDefinition.execute needs a ToolRunContext; tests pass a dummy. */
function run(tool: ToolDefinition, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return tool.execute(args, {} as never) as Promise<Record<string, unknown>>
}

/** Render the tool's text block for one result. */
function render(tool: ToolDefinition, value: unknown): string {
  const blocks = tool.output.render({}, value as never)
  const first = blocks[0]
  return first !== undefined && 'text' in first ? first.text : ''
}

describe('kube_list_contexts', () => {
  it('constructs and names itself after the capability prefix', () => {
    const tool = kubeListContextsTool(engineOf(new StubEngine([])))
    expect(tool.name).toBe('kube_list_contexts')
    expect(tool.description).toContain('Read-only')
    expect(tool.description).toContain('GUI')
    const properties = (tool.parameters as { properties?: Record<string, unknown> }).properties ?? {}
    expect(properties.cluster).toBeDefined()
    expect(Object.keys(properties)).toEqual(['cluster'])
    expect(tool.isConcurrencySafe?.({} as never)).toBe(true)
  })

  it('lists every registered cluster with contexts and the current context', async () => {
    const stub = new StubEngine([
      { id: 'k-11111111', name: 'prod', kubeconfigPaths: ['/home/user/.kube/prod.yaml'], createdAt: 1, updatedAt: 1, active: true },
      { id: 'k-22222222', name: 'staging', kubeconfigPaths: ['/home/user/.kube/staging.yaml'], createdAt: 2, updatedAt: 2, active: false },
    ], {
      'k-11111111': ['prod-sh', 'prod-bj'],
      'k-22222222': ['staging-1'],
    })
    const tool = kubeListContextsTool(engineOf(stub))
    const value = await run(tool, {})
    expect(value).toEqual({
      clusters: [
        { id: 'k-11111111', name: 'prod', active: true, currentContext: 'prod-sh', contexts: ['prod-sh', 'prod-bj'] },
        { id: 'k-22222222', name: 'staging', active: false, contexts: ['staging-1'] },
      ],
    })
    // The projection never carries a kubeconfig path or the write target.
    const serialized = JSON.stringify(value)
    expect(serialized).not.toContain('/home/user')
    expect(serialized).not.toContain('kubeconfig')
    expect(serialized).not.toContain('writeTarget')
    expect(serialized).not.toContain('profile')
    expect(serialized).not.toContain('export')
    // And it never wrote anything.
    expect(stub.applyCalls).toEqual([])
    const text = render(tool, value)
    expect(text).toContain('cluster | id | active | current context | contexts')
    expect(text).toContain('prod-sh, prod-bj')
  })

  it('resolves the cluster filter by id and by display name', async () => {
    const stub = new StubEngine([
      { id: 'k-11111111', name: 'prod', kubeconfigPaths: ['/a'], createdAt: 1, updatedAt: 1, active: true },
    ], { 'k-11111111': ['prod-sh'] })
    const tool = kubeListContextsTool(engineOf(stub))
    expect(await run(tool, { cluster: 'k-11111111' })).toEqual({
      clusters: [{ id: 'k-11111111', name: 'prod', active: true, currentContext: 'prod-sh', contexts: ['prod-sh'] }],
    })
    expect(await run(tool, { cluster: ' PROD ' })).toEqual({
      clusters: [{ id: 'k-11111111', name: 'prod', active: true, currentContext: 'prod-sh', contexts: ['prod-sh'] }],
    })
  })

  it('sends an unknown cluster to the GUI instead of guessing', async () => {
    const tool = kubeListContextsTool(engineOf(new StubEngine([])))
    const error = await run(tool, { cluster: 'nope' }).catch(caught => caught)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain("cluster 'nope' is not registered")
    expect((error as Error).message).toContain('GUI')
  })

  it('keeps the other clusters when one cannot be read', async () => {
    const stub = new StubEngine([
      { id: 'k-11111111', name: 'prod', kubeconfigPaths: ['/a'], createdAt: 1, updatedAt: 1, active: true },
      { id: 'k-22222222', name: 'broken', kubeconfigPaths: ['/b'], createdAt: 2, updatedAt: 2, active: false },
    ], { 'k-11111111': ['prod-sh'], 'k-22222222': [] })
    const tool = kubeListContextsTool(engineOf(stub))
    const value = await run(tool, {})
    expect(value).toEqual({
      clusters: [
        { id: 'k-11111111', name: 'prod', active: true, currentContext: 'prod-sh', contexts: ['prod-sh'] },
        { id: 'k-22222222', name: 'broken', active: false, contexts: [] },
      ],
    })
  })

  it('explains an empty registry in the rendered text', () => {
    expect(renderClusters([])).toContain('dsh-kube panel (GUI)')
    expect(renderClusters([{ id: 'k-1', name: 'prod', active: true, contexts: [] }])).toContain('(not set)')
  })
})
