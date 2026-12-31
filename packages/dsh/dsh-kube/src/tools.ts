/**
 * Agent tool surface: `kube_list_contexts`, the only kube tool.
 *
 * A switch changes the user's global environment (their terminals immediately
 * use the new context), so it stays a GUI action with a confirmation dialog.
 * The model only gets a read-only projection: cluster and context names, never
 * a kubeconfig path, file content or credential.
 *
 * @module @zlink-cloudtech/dsh-kube/tools
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { KubeEngine } from '@zlink-cloudtech/kube-core'

/** One text content block (the only render shape this tool emits). */
function text(value: string): ContentBlock[] {
  return [{ type: 'text', text: value }]
}

/** One cluster row for the agent surface. */
export interface AgentClusterRow {
  /** Registration id (the stable handle for panel screenshots / messages). */
  id: string
  /** Display name the user chose. */
  name: string
  /** Whether this is the single terminal-active cluster. */
  active: boolean
  /** Context the active kubeconfig currently activates; absent for inactive clusters. */
  currentContext?: string
  /** Context names of this cluster. */
  contexts: string[]
}

/** Render the cluster list as a plain table (no ANSI, no JSON noise). */
export function renderClusters(rows: readonly AgentClusterRow[]): string {
  if (rows.length === 0) {
    return 'no Kubernetes clusters are registered — add one in the dsh-kube panel (GUI) first'
  }
  const header = 'cluster | id | active | current context | contexts'
  const separator = '--- | --- | --- | --- | ---'
  const lines = rows.map(row => [
    row.name,
    row.id,
    row.active ? 'yes' : 'no',
    row.active ? (row.currentContext ?? '(not set)') : '(inactive)',
    row.contexts.length === 0 ? '-' : row.contexts.join(', '),
  ].join(' | '))
  return [header, separator, ...lines].join('\n')
}

/**
 * Build the read-only `kube_list_contexts` tool.
 * @param engine - the plugin's engine (reads the local kubeconfigs only).
 * @returns the tool definition.
 */
export function kubeListContextsTool(engine: KubeEngine) {
  return defineTool({
    name: 'kube_list_contexts',
    description: 'List registered Kubernetes clusters with their contexts and the active cluster\'s current context. Read-only: it runs a local `kubectl config view`, never contacts a cluster, never shows kubeconfig or profile paths or credentials, and never switches or activates a context — the user must activate one cluster in the dsh-kube panel (GUI) first.',
    parameters: {
      cluster: { type: 'string', description: 'Optional registered cluster id or display name; omit to list every registered cluster.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          clusters: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                name: { type: 'string', required: true },
                active: { type: 'boolean', required: true },
                currentContext: { type: 'string' },
                contexts: { type: 'array', items: { type: 'string' }, required: true },
              },
            },
          },
        },
      },
      render: (_args, value: { clusters?: AgentClusterRow[] }) => text(renderClusters(value.clusters ?? [])),
    },
    // Reads the local registry and local kubeconfig files only; safe to overlap.
    isConcurrencySafe: () => true,
    async execute(args) {
      const wanted = args.cluster?.trim() ?? ''
      const clusters = wanted === '' ? engine.list() : [resolveCluster(engine, wanted)]
      const rows: AgentClusterRow[] = []
      for (const cluster of clusters) {
        try {
          const read = await engine.read(cluster.id)
          rows.push({
            id: cluster.id,
            name: cluster.name,
            active: read.active,
            ...(read.active && read.current !== undefined ? { currentContext: read.current } : {}),
            contexts: read.contexts.map(row => row.name),
          })
        } catch {
          // One unreadable cluster must not hide the others: report the names
          // known from the last successful read (empty before the first one).
          rows.push({
            id: cluster.id,
            name: cluster.name,
            active: cluster.active,
            ...(cluster.active && cluster.currentContext !== undefined ? { currentContext: cluster.currentContext } : {}),
            contexts: engine.cachedContexts(cluster.id),
          })
        }
      }
      return { clusters: rows }
    },
  })
}

/** Resolve an id or display name to a registered cluster, or explain the GUI step. */
function resolveCluster(engine: KubeEngine, wanted: string): { id: string; name: string; active: boolean; currentContext?: string } {
  const byId = engine.find(wanted)
  if (byId !== undefined) return byId
  const byName = engine.store.findByName(wanted)
  if (byName !== undefined) {
    const summary = engine.find(byName.id)
    if (summary !== undefined) return summary
  }
  throw new Error(`cluster '${wanted}' is not registered — add it in the dsh-kube panel (GUI) first; do not guess or invent cluster names`)
}
