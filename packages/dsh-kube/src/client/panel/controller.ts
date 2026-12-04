/**
 * K8s panel controller: the single owner of the panel's view state.
 *
 * Framework-free (structural, dsh-ssh panel/controller.ts style) so the
 * sidebar row, the dialogs and the React page share one tiny subscription
 * surface. The state lives for the browser session only (no persistence).
 *
 * It lives here rather than in the component because the layout mounts a
 * keyed page only while its panel is selected: component-local state would
 * drop the selected cluster, the context rows and the backup list on every
 * panel switch, and the panel would re-read kubeconfig each time.
 *
 * Nothing here touches the filesystem: the Host half owns reads, writes,
 * backups and the stale-file check. This module never imports React.
 */
import type { KubeActivationStatus, KubeBackupInfo, KubeClusterSummary, KubeContextsResult, KubeErrorCode } from '../../protocol.ts'

/** A failure the panel shows in its error bar. */
export interface KubePanelError {
  /** Human-readable message (kubectl stderr excerpt when kubectl failed). */
  message: string
  /** Stable wire code the view branches on, when the route sent one. */
  code?: KubeErrorCode
}

/** Immutable controller snapshot for UI subscriptions. */
export interface KubePanelSnapshot {
  /** Every registered cluster, in store order. */
  clusters: readonly KubeClusterSummary[]
  /** The cluster the right pane shows; undefined until one is selected. */
  clusterId?: string
  /** The last successful read of {@link KubePanelSnapshot.clusterId}. */
  data?: KubeContextsResult
  /** Whether a read is in flight for the selected cluster. */
  loading: boolean
  /** The failure of the last read / action, cleared by the next successful one. */
  error?: KubePanelError
  /** Backups of the selected cluster, newest first. */
  backups: readonly KubeBackupInfo[]
  /** Last terminal activation status read (global, with the selected cluster preview). */
  activation?: KubeActivationStatus
  /** Failure of the last activation-status read. */
  activationError?: KubePanelError
  /** The context row the user selected (apply is enabled when it differs from the current one). */
  selectedContext?: string
  /** Whether an apply/restore/delete is in flight; the actionable controls disable. */
  busy: boolean
}

/** The panel state owner the view reads. */
export class KubePanelController {
  private clusters: readonly KubeClusterSummary[] = []
  private clusterId: string | undefined
  private data: KubeContextsResult | undefined
  private loading = false
  private error: KubePanelError | undefined
  private backups: readonly KubeBackupInfo[] = []
  private activation: KubeActivationStatus | undefined
  private activationError: KubePanelError | undefined
  private selectedContext: string | undefined
  private busy = false
  private listeners = new Set<() => void>()
  /** Cached so getSnapshot is referentially stable between changes. */
  private snapshot: KubePanelSnapshot = {
    clusters: [],
    loading: false,
    backups: [],
    busy: false,
  }

  /** The current immutable snapshot. */
  getSnapshot(): KubePanelSnapshot {
    return this.snapshot
  }

  /**
   * Subscribe to snapshot changes.
   * @param listener - called after every commit.
   * @returns the unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Replace the cluster list with a fresh store read. A cluster that is no
   * longer registered cannot stay selected, and its read data goes with it.
   * @param clusters - every registered cluster, in store order.
   */
  setClusters(clusters: readonly KubeClusterSummary[]): void {
    this.clusters = clusters
    if (this.clusterId !== undefined && !clusters.some(cluster => cluster.id === this.clusterId)) {
      this.clusterId = undefined
      this.data = undefined
      this.backups = []
      this.selectedContext = undefined
      this.loading = false
    }
    this.commit()
  }

  /**
   * Select the cluster shown in the right pane. The read data, the backups and
   * the row selection belong to the previous cluster and are dropped; the view
   * re-reads with {@link KubePanelController.beginLoad}.
   * @param id - the cluster id.
   */
  selectCluster(id: string): void {
    if (this.clusterId === id) return
    this.clusterId = id
    this.data = undefined
    this.backups = []
    this.selectedContext = undefined
    this.error = undefined
    this.loading = false
    this.commit()
  }

  /** Start a read of the selected cluster; the error bar clears. */
  beginLoad(): void {
    this.loading = true
    this.error = undefined
    this.commit()
  }

  /**
   * Store a successful read. The row selection is kept while that context
   * still exists and otherwise falls back to the current one, so a refresh in
   * the middle of a decision does not silently re-point the apply button.
   * @param data - the fresh merged view.
   */
  loadSuccess(data: KubeContextsResult): void {
    this.data = data
    this.loading = false
    this.error = undefined
    const names = data.contexts.map(context => context.name)
    const keep = this.selectedContext !== undefined && names.includes(this.selectedContext)
    this.selectedContext = keep ? this.selectedContext : data.current
    this.commit()
  }

  /**
   * Store a failed read or action.
   * @param error - the message and optional wire code.
   */
  loadError(error: KubePanelError): void {
    this.loading = false
    this.error = error
    this.commit()
  }

  /**
   * Select the context row a later apply would write.
   * @param name - the context name, or undefined to clear the selection.
   */
  setSelectedContext(name: string | undefined): void {
    if (this.selectedContext === name) return
    this.selectedContext = name
    this.commit()
  }

  /**
   * Replace the backup list of the selected cluster (newest first).
   * @param backups - the backups the Host reports.
   */
  setBackups(backups: readonly KubeBackupInfo[]): void {
    this.backups = backups
    this.commit()
  }

  /**
   * Replace the terminal activation status.
   * @param activation - the status read for the selected cluster, when any.
   */
  setActivation(activation: KubeActivationStatus | undefined): void {
    this.activation = activation
    this.activationError = undefined
    this.commit()
  }

  /**
   * Record a failed activation-status read without touching the context view.
   * @param error - the message and optional wire code.
   */
  setActivationError(error: KubePanelError): void {
    this.activationError = error
    this.commit()
  }

  /** Drop the last activation status (for example after a cluster disappears). */
  clearActivation(): void {
    this.activation = undefined
    this.activationError = undefined
    this.commit()
  }

  /**
   * Mark a mutating action (apply, restore, delete) as in flight.
   * @param busy - true while the request runs.
   */
  setBusy(busy: boolean): void {
    if (this.busy === busy) return
    this.busy = busy
    this.commit()
  }

  private commit(): void {
    this.snapshot = {
      clusters: this.clusters,
      clusterId: this.clusterId,
      data: this.data,
      loading: this.loading,
      error: this.error,
      backups: this.backups,
      activation: this.activation,
      activationError: this.activationError,
      selectedContext: this.selectedContext,
      busy: this.busy,
    }
    for (const listener of [...this.listeners]) listener()
  }
}
