/**
 * Wire contract shared by the dsh-kube Host half and its browser half.
 *
 * Everything here is data only — no node imports — so the client bundle can
 * consume the same shapes the routes return. Secrets never appear in these
 * types: kubeconfig paths are panel-only metadata, and no token, certificate
 * or file content is ever modelled.
 *
 * @module @zlink-cloudtech/dsh-kube/protocol
 */

/** Route paths of the /api/dsh-kube family (exact paths; ids travel as query/body). */
export const KUBE_API = {
  /** GET list, POST create. */
  clusters: '/api/dsh-kube/clusters',
  /** GET one, PATCH update, DELETE remove (id query parameter). */
  cluster: '/api/dsh-kube/cluster',
  /** GET merged contexts + current-context + write target + snapshot. */
  contexts: '/api/dsh-kube/contexts',
  /** POST switch the active context. */
  useContext: '/api/dsh-kube/use-context',
  /** GET backup list for one cluster. */
  backups: '/api/dsh-kube/backups',
  /** POST restore one backup. */
  restore: '/api/dsh-kube/restore',
  /** GET the terminal activation state (optional cluster for the export preview). */
  activation: '/api/dsh-kube/activation',
  /** POST activate one cluster in the terminal profile. */
  activate: '/api/dsh-kube/activate',
  /** POST remove the terminal activation. */
  deactivate: '/api/dsh-kube/deactivate',
  /** POST install or update the one-time shell hook. */
  hookInstall: '/api/dsh-kube/hook/install',
  /** POST remove the one-time shell hook. */
  hookUninstall: '/api/dsh-kube/hook/uninstall',
} as const

/** Stable error codes the routes and the engine agree on. */
export type KubeErrorCode =
  | 'E_NO_KUBECONFIG'
  | 'E_KUBECONFIG_UNREADABLE'
  | 'E_KUBECTL_NOT_FOUND'
  | 'E_CONTEXT_NOT_FOUND'
  | 'E_STALE_FILE'
  | 'E_AMBIGUOUS'
  | 'E_APPLY_FAILED'
  | 'E_RESTORE_FAILED'
  | 'E_LOCKED'
  | 'E_CLUSTER_REMOVED'
  | 'E_INVALID_NAME'
  | 'E_INVALID_INPUT'
  | 'E_CLUSTER_NOT_ACTIVE'
  | 'E_CLUSTER_ACTIVE'
  | 'E_ACTIVATION_DRIFT'
  | 'E_ACTIVATION_FAILED'
  | 'E_ACTIVE_PROFILE_CHANGED'
  | 'E_PROFILE_UNSUPPORTED'
  | 'E_PROFILE_NOT_FOUND'
  | 'E_PROFILE_NOT_TEXT'
  | 'E_PROFILE_TOO_LARGE'
  | 'E_PROFILE_AMBIGUOUS'
  | 'E_PROFILE_UNREADABLE'
  | 'E_PROFILE_WRITE_FAILED'

/** The uniform error body every route emits. */
export interface KubeErrorBody {
  /** Human-readable message; kubectl stderr excerpt when the failure came from kubectl. */
  error: string
  /** Stable code the client branches on. */
  code?: KubeErrorCode
}

/** One kubeconfig file's state at read time; the optimistic lock for writes. */
export interface KubeFileSnapshot {
  /** Absolute path after ~ expansion. */
  path: string
  /** Modification time in milliseconds. */
  mtimeMs: number
  /** Size in bytes. */
  size: number
  /** SHA-256 of the file content (hex). */
  sha256: string
}

/** The read snapshot an apply/restore request must echo back. */
export interface KubeSnapshot {
  /** The file kubectl writes `current-context` into (first file in the merged list). */
  writeTarget: string
  /** Every existing file of the merged view, in merge order. */
  files: KubeFileSnapshot[]
}

/** One context row of the merged view. */
export interface KubeContextRow {
  /** Context name (the operation unit). */
  name: string
  /** Cluster this context points at. */
  cluster: string
  /** User this context authenticates as. */
  user: string
  /** Default namespace declared by the context, when any. */
  namespace?: string
}

/** Non-fatal problems the merge produced (missing path, empty directory, unreadable file). */
export interface KubeWarning {
  /** Kind of problem. */
  code: 'missing-path' | 'empty-dir' | 'unreadable'
  /** Human-readable message. */
  message: string
  /** The path the problem belongs to. */
  path?: string
}

/** Cluster read status. */
export type KubeClusterStatus =
  | { kind: 'ok' }
  | { kind: 'error'; message: string; code?: KubeErrorCode }

/** Shell syntax the export block is written in. */
export type KubeShellKind = 'zsh' | 'bash' | 'fish' | 'posix' | 'powershell'

/** Which side effect an activation record uses; new records are always `manual`. */
export type KubeActivationEffector = 'shell-profile' | 'manual'

/** Why a recorded activation is not currently effective. */
export type KubeActivationDrift =
  | 'files-changed'
  | 'cluster-missing'

/** The resolved profile file the legacy export block lives in. */
export interface KubeProfileInfo {
  /** Configured or detected path (as shown to the user). */
  path: string
  /** Real path actually read and written (symlinks resolved). */
  target: string
  /** Export syntax for this file. */
  shell: KubeShellKind
  /** Whether the path came from the setting or detection. */
  source: 'configured' | 'detected'
  /** Whether the target exists as a regular file. */
  exists: boolean
  /** Whether the target can be read. */
  readable: boolean
  /** Whether the target can be written. */
  writable: boolean
  /** Snapshot for the optimistic lock; absent when unreadable. */
  snapshot?: KubeFileSnapshot
}

/** How the one-time shell hook stands against the current rendering. */
export type KubeHookState = 'installed' | 'missing' | 'outdated' | 'ambiguous' | 'unsupported'

/** The one-time shell hook that lets non-interactive shells read the state file. */
export interface KubeHookStatus {
  /** installed: block matches; missing: absent; outdated: differs; ambiguous: malformed/multiple/unreadable; unsupported. */
  state: KubeHookState
  /** Configured or detected hook file path. */
  path?: string
  /** Real path actually written (symlinks resolved). */
  target?: string
  /** Hook syntax of the target file. */
  shell?: KubeShellKind
  /** Whether the path came from the setting or detection. */
  source?: 'configured' | 'detected'
  /** Whether the target exists as a regular file. */
  exists?: boolean
  /** Whether the target can be written (or created when missing). */
  writable?: boolean
  /** Snapshot for the optimistic lock; absent when missing/unreadable. */
  snapshot?: KubeFileSnapshot
  /** First KUBECONFIG assignment outside the managed blocks (1-based line). */
  existingKubeconfigLine?: number
  /** Why the hook file could not be evaluated. */
  error?: string
  /** The hook block this build would write (for the confirmation dialog). */
  preview?: string
}

/** The Host process.env projection state. */
export interface KubeHostEnvStatus {
  /** Whether the exportToHost setting is on. */
  enabled: boolean
  /** Whether the Host KUBECONFIG currently equals the active value. */
  applied: boolean
}

/** A legacy `export KUBECONFIG` block that predates the hook. */
export interface KubeLegacyBlock {
  /** Profile file that holds the block. */
  path: string
  /** Snapshot for the optimistic lock. */
  snapshot?: KubeFileSnapshot
  /** Cluster id recorded in the block, when readable. */
  clusterId?: string
}

/** The terminal activation state and the preview of one cluster's export. */
export interface KubeActivationStatus {
  /** A cluster is recorded as active. */
  active: boolean
  /** The record is verifiably in effect (cluster exists and files still match). */
  effective: boolean
  /** Recorded active cluster id. */
  clusterId?: string
  /** Recorded active cluster display name. */
  clusterName?: string
  /** Which effector the record uses; new records are `manual`. */
  effector?: KubeActivationEffector
  /** Files the export would contain (either the requested cluster or the active one). */
  files?: string[]
  /** The joined KUBECONFIG value. */
  exportValue?: string
  /** Why the record is not effective. */
  drift?: KubeActivationDrift
  /** Non-fatal path resolution warnings for the previewed cluster. */
  warnings?: KubeWarning[]
  /** Why the previewed cluster's files could not be resolved. */
  previewError?: string
  /** Host process.env projection. */
  hostEnv: KubeHostEnvStatus
  /** One-time shell hook state. */
  hook: KubeHookStatus
  /** Legacy export block still present in a profile. */
  legacy?: KubeLegacyBlock
}

/** Activate request. */
export interface KubeActivateRequest {
  /** Cluster id. */
  id: string
  /** Ignored (kept for old clients); activation always projects the state file and Host env. */
  effector?: KubeActivationEffector
  /** Ignored (kept for old clients). */
  profile?: KubeFileSnapshot
}

/** Deactivate request. */
export interface KubeDeactivateRequest {
  /** Legacy profile snapshot, used only when a legacy export block is removed. */
  profile?: KubeFileSnapshot
}

/** Install (or update) the one-time shell hook request. */
export interface KubeHookInstallRequest {
  /** Snapshot of the hook target file from the activation status. */
  profile?: KubeFileSnapshot
  /** Snapshot of the legacy profile block to migrate out. */
  legacy?: KubeFileSnapshot
}

/** Remove the one-time shell hook request. */
export interface KubeHookUninstallRequest {
  /** Snapshot of the hook target file from the activation status. */
  profile?: KubeFileSnapshot
}

/** One registered cluster as the panel and the list route report it. */
export interface KubeClusterSummary {
  /** Stable id generated by the Host. */
  id: string
  /** User-chosen display name, unique in the store. */
  name: string
  /** Registered kubeconfig paths, as the user typed them (~ preserved). */
  kubeconfigPaths: string[]
  /** Free-form note. */
  description?: string
  /** Creation timestamp (ms). */
  createdAt: number
  /** Last-change timestamp (ms). */
  updatedAt: number
  /** Last known read status; absent until the cluster was read once. */
  status?: KubeClusterStatus
  /** Last known current-context; absent when never read. */
  currentContext?: string
  /** Last known context count; absent when never read. */
  contextCount?: number
  /** Last known write target; absent when never read. */
  writeTarget?: string
  /** Whether this cluster is the single terminal-active cluster. */
  active: boolean
}

/** Creation payload. */
export interface KubeClusterPayload {
  /** Display name. */
  name: string
  /** One or more kubeconfig files or directories. */
  kubeconfigPaths: string[]
  /** Optional note. */
  description?: string
}

/** Patch payload: every field optional, omitted fields keep their stored value. */
export interface KubeClusterPatch {
  /** New display name. */
  name?: string
  /** New path list (replaces the stored list). */
  kubeconfigPaths?: string[]
  /** New note; an empty string clears it. */
  description?: string
}

/** Result of reading one cluster. */
export interface KubeContextsResult {
  /** The cluster entry, with the freshly read status merged in. */
  cluster: KubeClusterSummary
  /** The merged current-context (undefined when none is set). */
  current?: string
  /** Whether this cluster is the single terminal-active cluster. */
  active: boolean
  /** Contexts of the merged view, in kubeconfig order. */
  contexts: KubeContextRow[]
  /** The file a switch writes to. */
  writeTarget: string
  /** The optimistic-lock snapshot. */
  snapshot: KubeSnapshot
  /** Non-fatal merge warnings. */
  warnings: KubeWarning[]
}

/** One backup entry, newest first. */
export interface KubeBackupInfo {
  /** Backup file name (also the id used to restore). */
  id: string
  /** Creation timestamp (ms). */
  at: number
  /** The current-context recorded in the backup, when the file declared one. */
  currentContext?: string
  /** Backup size in bytes. */
  bytes: number
}

/** Switch request. */
export interface KubeApplyRequest {
  /** Cluster id. */
  id: string
  /** Target context name. */
  context: string
  /** Snapshot echoed from the read that produced the button. */
  snapshot: KubeSnapshot
}

/** Switch result. */
export interface KubeApplyResult {
  /** The context that was active before the switch, when the file had one. */
  previous?: string
  /** The context now active (verified by reading the merged view back). */
  current: string
  /** The backup created before the write. */
  backupId: string
}

/** Restore request; omitted backupId restores the newest backup. */
export interface KubeRestoreRequest {
  /** Cluster id. */
  id: string
  /** Backup id to restore; defaults to the newest. */
  backupId?: string
  /** Snapshot echoed from the read that produced the button. */
  snapshot: KubeSnapshot
}

/** Restore result. */
export interface KubeRestoreResult {
  /** The current-context after the restore (undefined when the backup had none). */
  current?: string
}

/** GET /api/dsh-kube/clusters response. */
export interface KubeClusterList {
  /** Every registered cluster, in store order. */
  clusters: KubeClusterSummary[]
}

/** POST /api/dsh-kube/clusters and PATCH /api/dsh-kube/cluster response. */
export interface KubeClusterResult {
  /** The created or updated cluster. */
  cluster: KubeClusterSummary
}

/** DELETE /api/dsh-kube/cluster response. */
export interface KubeDeleteResult {
  /** Always true when the route succeeded. */
  removed: true
}

/** GET /api/dsh-kube/backups response, newest first. */
export interface KubeBackupList {
  /** Backups of the cluster, newest first. */
  backups: KubeBackupInfo[]
}
