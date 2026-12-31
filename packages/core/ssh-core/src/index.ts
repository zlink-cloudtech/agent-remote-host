/**
 * ssh-core: the SSH domain engine shared by every remote-host app.
 *
 * A host store (one owner-only JSON file whose path the app supplies), the
 * ssh2 connection pool with jump hosts and ProxyCommand, exec, PTY shells,
 * SFTP transfers, local port-forward tunnels and cluster execution. It knows
 * nothing about DSH, HTTP or a terminal UI; apps add those surfaces.
 * @module @zlink-cloudtech/ssh-core
 */

export { SshEngine } from './engine.ts'
export type { EngineOptions, KeyboardInteractiveHandler, PoolRecord, ShellSession, TunnelRecord } from './engine.ts'
export { DEFAULT_CONNECT_TIMEOUT_MS } from './engine/connection-pool.ts'
export { hasClusterSelector, type ClusterSelector } from './engine/cluster.ts'
export {
  HostStore,
  expandHome,
  normalizeAgentPath,
  normalizeProxyCommand,
  parseForwardAgentValue,
  sshConfigPath,
  validateAlias,
  validateHostPayload,
} from './store.ts'
export type * from './protocol.ts'
