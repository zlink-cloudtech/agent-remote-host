/**
 * dsh-kube — host half.
 *
 * Mounts the cluster registry, the /api/dsh-kube route family, the read-only
 * `kube_list_contexts` agent tool, a system-prompt announcement, and the
 * `dshKube` cordis service a sibling plugin injects. The browser half
 * (`./client`) contributes the K8s page to the remote shell.
 *
 * Every kubectl call is a local `kubectl config` operation: the plugin never
 * contacts an API server, never runs an exec credential plugin, and never
 * stores a credential — kubeconfig files stay the single source of truth.
 *
 * @module @zlink-cloudtech/dsh-kube
 */

import type { Context, Fiber } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { ClusterStore, DEFAULT_COMMAND_TIMEOUT_MS, KubeEngine } from '@zlink-cloudtech/kube-core'
import { DSH_KUBE_FILE_NAMES, dshKubeDataPaths } from './data-paths.ts'
import { dshHome } from './dsh-home.ts'
import { makeRoutes } from './routes.ts'
import { DSH_KUBE_API_VERSION, DSH_KUBE_SERVICE, type DshKubeCluster, type DshKubeService } from './service.ts'
import { kubeListContextsTool } from './tools.ts'
import { captureConnection } from './connection-trust.ts'
import { mountOnce } from './mount-once.ts'
import { PLUGIN_TOOL_SECTION_ORDERS, visibleToolText } from './tool-surface.ts'
import type { KubeClusterSummary } from './protocol.ts'

/** Stable cordis plugin name. */
export const name = 'kube'

/** Services required before the kube surfaces can mount. */
export const inject = ['webServer', 'tools', 'systemPrompt']

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Volatile config values were committed into the running instance without a
     * remount (cordis-plugin-loader); dispatched to the owning fiber only.
     * @param paths - the changed config paths, as key arrays.
     * @mode emit
     */
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

/** Plugin config as a profile patch declares it, before schema resolution. */
export interface Config {
  /** Master switch for the plugin (routes, tools, prompt section, service). */
  enabled?: boolean
  /** When true, a system-prompt section announces the plugin to every agent. */
  announceToAgent?: boolean
  /** kubectl executable name or absolute path; empty means `kubectl` from PATH. */
  kubectlPath?: string
  /** Ceiling for one kubectl invocation in milliseconds. */
  commandTimeoutMs?: number
  /** Shell hook file override (zsh .zshenv, bash .bashrc or fish config.fish); empty auto-detects. */
  shellProfilePath?: string
  /** Project the active KUBECONFIG onto the Host process.env so agent shells inherit it. */
  exportToHost?: boolean
}

/** The stable reference a `volatile()` config field resolves to; its owner updates it in place. */
interface ConfigRef<T> {
  /** @returns the field's current value. */
  get(): T
}

/** One resolved config field: a live reference, or a plain value from a hand-built context. */
type ConfigField<T> = ConfigRef<T> | T

/** The config the Host hands to {@link apply} — the runtime face of {@link Config}. */
export interface ResolvedConfig {
  enabled?: ConfigField<boolean>
  announceToAgent?: ConfigField<boolean>
  kubectlPath?: ConfigField<string>
  commandTimeoutMs?: ConfigField<number>
  shellProfilePath?: ConfigField<string>
  exportToHost?: ConfigField<boolean>
}

/**
 * Plugin config schema. Every field is `volatile()`: the loader commits an edit
 * into the running instance and announces `loader/volatile-update` instead of
 * remounting the plugin, so a kubectl path change reaches the next invocation
 * without dropping the panel or the published service.
 */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  announceToAgent: z.boolean().default(false).volatile(),
  kubectlPath: z.string().default('').volatile()
    .description('kubectl executable name or absolute path; empty means kubectl from PATH.'),
  commandTimeoutMs: z.number().step(1).min(1_000).max(600_000).default(DEFAULT_COMMAND_TIMEOUT_MS).volatile()
    .description('Ceiling for one kubectl config invocation in milliseconds.'),
  shellProfilePath: z.string().default('').volatile()
    .description('Shell hook file override (zsh .zshenv, bash .bashrc or fish config.fish); empty auto-detects.'),
  exportToHost: z.boolean().default(true).volatile()
    .description('Set the Host process.env KUBECONFIG to the active cluster so agent shells inherit it.'),
})

/** Schema defaults, re-read for hand-built test contexts (the loader applies them normally). */
const DEFAULT_ENABLED = true
const DEFAULT_ANNOUNCE = false
const DEFAULT_KUBECTL_PATH = ''
const DEFAULT_SHELL_PROFILE_PATH = ''
const DEFAULT_EXPORT_TO_HOST = true

/** Read one resolved config field, following the live reference the schema produces. */
function readConfigField<T>(field: ConfigField<T> | undefined, fallback: T): T {
  if (field === undefined) return fallback
  if (typeof field === 'object' && field !== null && typeof (field as ConfigRef<T>).get === 'function') {
    const value = (field as ConfigRef<T>).get()
    return value === undefined ? fallback : value
  }
  return field as T
}

/**
 * The loader's own record of the profile entry this instance was activated
 * from, which carries the row's raw config — the user's own declaration, as
 * opposed to the schema defaults and the inherited bundle layers.
 */
interface LoaderEntry {
  options?: { config?: unknown }
}

/** Raw config the profile declares for this entry, when the loader exposes it. */
function profileConfig(ctx: Context): Record<string, unknown> | undefined {
  const entry = (ctx.fiber as Fiber & { entry?: LoaderEntry }).entry
  const config = entry?.options?.config
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return undefined
  return config as Record<string, unknown>
}

/** Order of the announcement section: right after the SSH band, before the task board. */
const SECTION_ORDER = PLUGIN_TOOL_SECTION_ORDERS.ssh + 10

/** The single agent-tool name this plugin's announcement describes. */
const KUBE_TOOL_NAMES = ['kube_list_contexts'] as const

/** Model-facing announcement: plugin presence, capability and limits. */
export const KUBE_GUIDANCE = '本机已安装 dsh-kube 插件（Kubernetes context 管理）：侧边栏「远程」面板的 K8s 标签（壳缺席时为独立「K8s」入口）。能力：登记集群＝名称 + kubeconfig 路径（可多条，文件或目录），读取合并视图的 current-context 与 context 列表；用户必须先在 GUI 中把一个集群「激活到终端」；激活后本会话 shell 的 KUBECONFIG 指向激活集群（宿主进程环境变量），新开的终端与已装 shell 钩子的 zsh/fish 也生效，激活后才能经二次确认切换该集群的当前 context。kube_list_contexts 只读列出已登记集群、各集群的 context 列表与激活集群的当前 context；没有切换或激活工具——切换会改变使用该 KUBECONFIG 的终端行为，必须由用户在 GUI 里确认。限制：全程只走本地 kubectl config，不连接集群、不浏览资源、不执行 exec/日志/apply；工具与服务面只给集群与 context 名称，不含 kubeconfig 路径、终端 profile 路径、export 值、文件内容或任何凭据；未登记的集群请引导用户去 GUI 添加，不得臆造。用户提到「k8s / kubernetes / 集群 / context / kubeconfig / 切换上下文 / 激活」时即指本插件。'

/**
 * Project one cluster summary onto the service face.
 *
 * Only names cross: no kubeconfig path, write target, file content or
 * credential — the context list is the last read this process remembers.
 * @param summary - the plugin's own panel projection.
 * @param contexts - cached context names of the cluster.
 * @returns the cluster as the service face reports it.
 */
function toServiceCluster(summary: KubeClusterSummary, contexts: readonly string[]): DshKubeCluster {
  return {
    id: summary.id,
    name: summary.name,
    active: summary.active,
    ...(summary.active && summary.currentContext !== undefined ? { currentContext: summary.currentContext } : {}),
    contexts: [...contexts],
  }
}

/**
 * Build the face a sibling plugin receives.
 * @param engine - the plugin's engine for this apply.
 * @returns the published service face (a thin forwarder, no state of its own).
 */
export function createKubeService(engine: KubeEngine): DshKubeService {
  return {
    apiVersion: DSH_KUBE_API_VERSION,
    clusters: {
      list: () => engine.list().map(summary => toServiceCluster(summary, engine.cachedContexts(summary.id))),
      find: (id) => {
        const summary = engine.find(id)
        return summary === undefined ? undefined : toServiceCluster(summary, engine.cachedContexts(id))
      },
    },
    contexts: async (id) => (await engine.read(id)).contexts.map(row => row.name),
    useContext: (id, name) => engine.useContext(id, name),
  }
}

/**
 * Mount the engine, routes, tool, service and announcement.
 * @param ctx - host plugin context carrying webServer/tools/systemPrompt.
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export const apply = mountOnce('@zlink-cloudtech/dsh-kube', applyImpl)

function applyImpl(ctx: Context, config?: ResolvedConfig): void {
  const store = new ClusterStore(dshKubeDataPaths().store)
  const engine = new KubeEngine(store, {
    dataDir: dshHome(),
    fileNames: DSH_KUBE_FILE_NAMES,
    kubectlPath: readConfigField(config?.kubectlPath, DEFAULT_KUBECTL_PATH),
    commandTimeoutMs: readConfigField(config?.commandTimeoutMs, DEFAULT_COMMAND_TIMEOUT_MS),
    shellProfilePath: readConfigField(config?.shellProfilePath, DEFAULT_SHELL_PROFILE_PATH),
    exportToHost: readConfigField(config?.exportToHost, DEFAULT_EXPORT_TO_HOST),
  })
  ctx.effect(() => () => { engine.dispose() }, 'dsh-kube: engine')

  const resolve = (): { enabled: boolean; announceToAgent: boolean } => {
    let enabled = readConfigField(config?.enabled, DEFAULT_ENABLED)
    // A profile seeded with enabled: false (for example from an aggregate line)
    // must not hide clusters the user already registered by hand.
    if (enabled === false && profileConfig(ctx)?.enabled === undefined && store.list().length > 0) {
      enabled = true
    }
    return {
      enabled,
      announceToAgent: readConfigField(config?.announceToAgent, DEFAULT_ANNOUNCE),
    }
  }

  // The connection bridge resolves authentication through its calling fiber;
  // capture it in a scope that injects both halves before routes use it.
  const connection = captureConnection(ctx, 'dsh-kube: connection trust')
  const routes = makeRoutes({ store, engine, connection })
  let disposeRoutes: (() => void) | undefined

  const tools = [kubeListContextsTool(engine)]
  let disposeTools: (() => void) | undefined

  let disposeSection: (() => void) | undefined

  // The sibling-plugin service (`dshKube`): published while the master switch
  // is on, withdrawn with it so dependent inject scopes are released.
  let disposeService: (() => void) | undefined

  const sync = (): void => {
    engine.setOptions({
      kubectlPath: readConfigField(config?.kubectlPath, DEFAULT_KUBECTL_PATH),
      commandTimeoutMs: readConfigField(config?.commandTimeoutMs, DEFAULT_COMMAND_TIMEOUT_MS),
      shellProfilePath: readConfigField(config?.shellProfilePath, DEFAULT_SHELL_PROFILE_PATH),
      exportToHost: readConfigField(config?.exportToHost, DEFAULT_EXPORT_TO_HOST),
    })
    const value = resolve()
    const wantSection = value.enabled && value.announceToAgent
    if (!wantSection && disposeSection !== undefined) {
      disposeSection()
      disposeSection = undefined
    }
    if (!value.enabled) {
      if (disposeRoutes !== undefined) {
        disposeRoutes()
        disposeRoutes = undefined
      }
      if (disposeTools !== undefined) {
        disposeTools()
        disposeTools = undefined
      }
      if (disposeService !== undefined) {
        disposeService()
        disposeService = undefined
      }
      engine.restoreHostEnv()
      return
    }
    if (wantSection && disposeSection === undefined) {
      disposeSection = ctx.systemPrompt.section({
        name: 'plugin:dsh-kube',
        order: SECTION_ORDER,
        // The announcement names the kube tool, so it renders only while that
        // tool is reachable for the rendering scope.
        text: visibleToolText(ctx.tools, KUBE_TOOL_NAMES, KUBE_GUIDANCE),
      })
    }
    if (disposeRoutes === undefined) {
      disposeRoutes = ctx.effect(
        () => {
          const disposers = routes.map(route => ctx.webServer.register(route))
          return () => { for (const dispose of disposers) dispose() }
        },
        'dsh-kube: routes',
      )
    }
    if (disposeTools === undefined) {
      disposeTools = ctx.effect(
        () => {
          const disposers = tools.map(tool => ctx.tools.register(tool))
          return () => { for (const dispose of disposers) dispose() }
        },
        'dsh-kube: tools',
      )
    }
    if (disposeService === undefined && typeof (ctx as { provide?: unknown }).provide === 'function') {
      disposeService = ctx.provide(DSH_KUBE_SERVICE, createKubeService(engine))
    }
    // Re-derive the state-file and Host-env projections from the activation
    // record: at startup (after a DSH restart) and after every volatile edit.
    void engine.syncProjection().catch(error => {
      console.warn('[dsh-kube] could not sync the active KUBECONFIG projection:', error instanceof Error ? error.message : error)
    })
  }

  // A settings edit is committed into this instance's config references and
  // announced on the owning fiber, so the surfaces are re-derived here.
  ctx.on('loader/volatile-update', () => { sync() })

  sync()
}