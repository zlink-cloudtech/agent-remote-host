/**
 * The cordis service `dsh-kube` publishes to sibling plugins.
 *
 * A plugin that needs the registered clusters or the active context injects
 * this service (`ctx.inject(['dshKube'], ...)`) instead of importing this
 * package. The face is a thin forwarder over the same `KubeEngine` instance
 * the routes and the agent tool drive, so a consumer and the panel always agree
 * on what the kubeconfigs currently say.
 *
 * This module is the published contract and is deliberately import-free: a
 * consuming package restates these declarations verbatim and resolves the
 * service by {@link DSH_KUBE_SERVICE} at runtime, so the two packages share a
 * shape without sharing a module.
 *
 * A cluster on this face carries only public names: no kubeconfig path, no
 * write-target file, no kubeconfig text, no token, certificate or exec plugin
 * argument ever crosses it. `useContext` is a WRITE: it rewrites the user's
 * `current-context`, which changes what every terminal of that user does — the
 * panel asks for confirmation before calling it, and a consumer must do the
 * same rather than switching contexts on its own.
 *
 * @module @zlink-cloudtech/dsh-kube/service
 */

/** Cordis service name the host half publishes the face under. */
export const DSH_KUBE_SERVICE = 'dshKube'

/** Version of this contract; a consumer restates the number it was built against. */
export const DSH_KUBE_API_VERSION = 2

/**
 * One registered cluster as the service reports it.
 *
 * `contexts` is the context list of the last read (empty before the cluster
 * was ever read); `currentContext` is absent when the kubeconfig declares
 * none. Both are names only — the files, their paths and their content stay
 * behind the plugin's own surfaces.
 */
export interface DshKubeCluster {
  /** Stable registration id. */
  id: string
  /** User-chosen display name. */
  name: string
  /** Whether this is the single terminal-active cluster. */
  active: boolean
  /** Context the active kubeconfig currently activates; absent for inactive clusters. */
  currentContext?: string
  /** Context names known from the last read. */
  contexts: string[]
}

/** One context switch result. */
export interface DshKubeSwitchResult {
  /** The context that was active before the switch, when the file declared one. */
  previous?: string
  /** The context now active (verified by reading the merged view back). */
  current: string
}

/**
 * The face a sibling plugin receives under the `dshKube` service name.
 *
 * Every member forwards to the engine: no gate, cache or state of its own lives
 * here, so a consumer is refused by exactly what refuses the panel.
 */
export interface DshKubeService {
  /** Contract version this face implements. */
  readonly apiVersion: typeof DSH_KUBE_API_VERSION
  /** The registered clusters the panel lists. */
  readonly clusters: {
    /** Every registered cluster, with its last read state; never runs kubectl. */
    list(): DshKubeCluster[]
    /** One cluster by id, or undefined when it is not registered. */
    find(id: string): DshKubeCluster | undefined
  }
  /**
   * Read the context names of one cluster (a fresh local `kubectl config view`).
   * @param id - registered cluster id.
   * @returns context names in merge order.
   */
  contexts(id: string): Promise<string[]>
  /**
   * Switch the active context. This WRITES the user's kubeconfig.
   * @param id - registered cluster id.
   * @param name - context to activate (must exist in the merged view).
   * @returns the previous and current context, verified by reading back.
   */
  useContext(id: string, name: string): Promise<DshKubeSwitchResult>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The dsh-kube face, published while the plugin's master switch is on. */
    dshKube: DshKubeService
  }
}
