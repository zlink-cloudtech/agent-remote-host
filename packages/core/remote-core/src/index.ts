/**
 * remote-core: domain-free plumbing for the remote-host cores and apps.
 *
 * Nothing here knows about DSH, SSH or Kubernetes. Callers pass every path
 * explicitly; this package never picks a data directory on its own.
 * @module @zlink-cloudtech/remote-core
 */

export { expandHome } from './home.ts'
export { writePrivateFileAtomic } from './private-file.ts'
