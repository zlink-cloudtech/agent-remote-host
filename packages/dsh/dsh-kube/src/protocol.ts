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

export type {
  KubeErrorCode,
  KubeErrorBody,
  KubeFileSnapshot,
  KubeSnapshot,
  KubeContextRow,
  KubeWarning,
  KubeClusterStatus,
  KubeShellKind,
  KubeActivationEffector,
  KubeActivationDrift,
  KubeProfileInfo,
  KubeHookState,
  KubeHookStatus,
  KubeHostEnvStatus,
  KubeLegacyBlock,
  KubeActivationStatus,
  KubeActivateRequest,
  KubeDeactivateRequest,
  KubeHookInstallRequest,
  KubeHookUninstallRequest,
  KubeClusterSummary,
  KubeClusterPayload,
  KubeClusterPatch,
  KubeContextsResult,
  KubeBackupInfo,
  KubeApplyRequest,
  KubeApplyResult,
  KubeRestoreRequest,
  KubeRestoreResult,
  KubeClusterList,
  KubeClusterResult,
  KubeDeleteResult,
  KubeBackupList,
} from '@zlink-cloudtech/kube-core/protocol'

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
