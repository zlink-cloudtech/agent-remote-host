/**
 * `remote-host kube …`: read and switch kubeconfig contexts of the clusters
 * registered in the CLI's own registry (`<data dir>/kube.json`). Like the
 * DSH plugin it only runs `kubectl config` and never contacts a cluster.
 * @module @zlink-cloudtech/remote-host/commands/kube
 */

import { ClusterStore, KubeEngine, kubeDataPaths, type KubeClusterSummary } from '@zlink-cloudtech/kube-core'
import { parseTokens, stringOption, UsageError, type OptionSpecs, type ParsedArgs } from '../args.ts'
import { resolveCommon, type CliIo, type CommonOptions, type GlobalOptions } from '../context.ts'
import { json, shellQuote, table } from '../output.ts'

/** Environment variable naming the kubectl binary (default: `kubectl` on PATH). */
export const KUBECTL_ENV = 'REMOTE_HOST_KUBECTL'

export const KUBE_USAGE = [
  'Usage: remote-host kube <command> [options]',
  '',
  'Commands:',
  '  list                          List registered clusters',
  '  contexts [cluster]            List contexts of a cluster (default: the active one)',
  '  activate <cluster>            Make a cluster active and print its export line',
  '  deactivate                    Clear the active cluster',
  '  use <context> [--cluster C]   Switch current-context (backup, verify, roll back on mismatch)',
  '',
  'Clusters are matched by id or name. They live in <data dir>/kube.json;',
  'register them there by hand (the format is documented in the README).',
  'Activation writes <data dir>/kube.active only; run the printed line, e.g.',
  '  eval "$(remote-host kube activate prod)"',
  'to point the current shell at the cluster.',
  '',
].join('\n')

/** Open the registry and engine for one invocation; the caller disposes. */
function openEngine(common: CommonOptions, io: CliIo): { store: ClusterStore; engine: KubeEngine } {
  const paths = kubeDataPaths(common.dataDir)
  const store = new ClusterStore(paths.store)
  const kubectlPath = io.env[KUBECTL_ENV]
  const engine = new KubeEngine(store, {
    dataDir: common.dataDir,
    env: io.env,
    // The CLI never edits the user's shell profile; the hook path stays unset.
    exportToHost: false,
    ...(kubectlPath !== undefined && kubectlPath !== '' ? { kubectlPath } : {}),
  })
  return { store, engine }
}

/**
 * Resolve a cluster argument (id or display name) to its id.
 * @param store - the registry.
 * @param ref - the user's argument.
 */
function clusterId(store: ClusterStore, ref: string): string {
  const record = store.find(ref) ?? store.findByName(ref)
  if (record === undefined) throw new Error(`cluster '${ref}' is not registered in ${store.path}`)
  return record.id
}

/** The active cluster's id, or an error that says how to pick one. */
function activeClusterId(store: ClusterStore): string {
  const record = store.activation()
  if (record === undefined) throw new Error("no cluster is active; run 'remote-host kube activate <cluster>' or pass a cluster")
  return record.clusterId
}

/** One `kube list` row. */
function listRow(cluster: KubeClusterSummary): string[] {
  return [cluster.active ? '*' : '', cluster.name, cluster.id, String(cluster.kubeconfigPaths.length), cluster.description ?? '']
}

/**
 * Run one `kube` subcommand.
 * @param command - the subcommand name.
 * @param tokens - tokens after the subcommand.
 * @param global - global options given before the group.
 * @param io - output streams and environment.
 * @param specs - global option table, merged into every subcommand's table.
 * @returns the process exit code.
 */
export async function runKube(command: string, tokens: readonly string[], global: GlobalOptions, io: CliIo, specs: OptionSpecs): Promise<number> {
  const common: CommonOptions = resolveCommon(global, {}, io.env)
  const parse = (extra: OptionSpecs, restAfter?: number): ParsedArgs => {
    const args = parseTokens(tokens, { ...specs, ...extra }, restAfter)
    Object.assign(common, resolveCommon(global, args.values, io.env))
    return args
  }
  switch (command) {
    case 'list': {
      const args = parse({})
      if (args.positionals.length > 0) throw new UsageError('list takes no positional arguments')
      const { engine } = openEngine(common, io)
      try {
        const clusters = engine.list()
        if (common.json) io.stdout(json(clusters))
        else if (clusters.length === 0) io.stderr(`no clusters registered in ${kubeDataPaths(common.dataDir).store}\n`)
        else io.stdout(table(['ACTIVE', 'NAME', 'ID', 'FILES', 'DESCRIPTION'], clusters.map(listRow)))
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'contexts': {
      const args = parse({})
      if (args.positionals.length > 1) throw new UsageError('contexts takes at most one cluster')
      const { store, engine } = openEngine(common, io)
      try {
        const id = args.positionals[0] !== undefined ? clusterId(store, args.positionals[0]) : activeClusterId(store)
        const result = await engine.read(id)
        if (common.json) {
          io.stdout(json(result))
        } else {
          io.stdout(table(['CURRENT', 'NAME', 'CLUSTER', 'USER', 'NAMESPACE'], result.contexts.map(row => [
            result.active && row.name === result.current ? '*' : '',
            row.name,
            row.cluster,
            row.user,
            row.namespace ?? '',
          ])))
          if (!result.active) io.stderr(`cluster '${result.cluster.name}' is not active; current-context is shown only for the active cluster\n`)
          for (const warning of result.warnings) io.stderr(`warning: ${warning.message}\n`)
        }
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'activate': {
      const args = parse({})
      const ref = args.positionals[0]
      if (ref === undefined || args.positionals.length > 1) throw new UsageError('activate takes exactly one <cluster>')
      const { store, engine } = openEngine(common, io)
      try {
        const status = await engine.activate(clusterId(store, ref))
        if (common.json) {
          io.stdout(json(status))
        } else {
          io.stdout(`export KUBECONFIG=${shellQuote(status.exportValue ?? '')}\n`)
          io.stderr(`activated '${status.clusterName ?? ref}'; run the line above (or eval this command) in your shell\n`)
        }
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'deactivate': {
      const args = parse({})
      if (args.positionals.length > 0) throw new UsageError('deactivate takes no positional arguments')
      const { engine } = openEngine(common, io)
      try {
        const status = await engine.deactivate()
        if (common.json) io.stdout(json(status))
        else io.stdout('unset KUBECONFIG\n')
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'use': {
      const args = parse({ cluster: { type: 'string' } })
      const context = args.positionals[0]
      if (context === undefined || args.positionals.length > 1) throw new UsageError('use takes exactly one <context>')
      const { store, engine } = openEngine(common, io)
      try {
        const ref = stringOption(args, 'cluster')
        const id = ref !== undefined ? clusterId(store, ref) : activeClusterId(store)
        const result = await engine.apply(id, context)
        if (common.json) io.stdout(json(result))
        else if (result.backupId === '') io.stdout(`current-context is already '${result.current}'\n`)
        else io.stdout(`switched current-context ${result.previous !== undefined ? `'${result.previous}' -> ` : ''}'${result.current}' (backup ${result.backupId})\n`)
        return 0
      } finally {
        engine.dispose()
      }
    }
    default:
      throw new UsageError(command === '' ? 'missing kube command' : `unknown kube command '${command}'`)
  }
}