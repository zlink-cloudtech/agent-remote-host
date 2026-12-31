/**
 * kube-core: kubeconfig context management shared by every remote-host app.
 *
 * A cluster registry (one owner-only JSON file), the merged KUBECONFIG view
 * read through `kubectl config` only (never contacting a cluster), the
 * guarded current-context switch with backup, read-back and rollback, and
 * the single-cluster activation with its state file, optional process-env
 * projection and one-time shell hook. Every file location comes from the app.
 * @module @zlink-cloudtech/kube-core
 */

export {
  DEFAULT_KUBE_FILE_NAMES,
  KubeEngine,
  kubeDataPaths,
  parseConfigView,
  type KubeDataFileNames,
  type KubeDataPaths,
  type KubeEngineOptions,
} from './engine.ts'
export { BACKUP_KEEP, BackupStore, isBackupId } from './backups.ts'
export {
  ClusterStore,
  KubeError,
  MAX_DESCRIPTION_LENGTH,
  MAX_KUBECONFIG_PATHS,
  MAX_NAME_LENGTH,
  STORE_VERSION,
  type KubeActivationRecord,
  type KubeClusterRecord,
} from './store.ts'
export { DEFAULT_COMMAND_TIMEOUT_MS, DEFAULT_KUBECTL } from './kubectl.ts'
export { KUBECONFIG_EXTENSIONS } from './kubeconfig.ts'
export { readState } from './state-file.ts'
export type * from './protocol.ts'
