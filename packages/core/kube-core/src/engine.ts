/**
 * KubeEngine: every context-level operation the routes, the agent tool and the
 * `dshKube` service drive.
 *
 * Reading resolves the registered paths into the merged `KUBECONFIG` view and
 * asks kubectl once for the whole document (`config view -o json`, never
 * `--raw`), which touches no cluster and runs no exec credential plugin.
 *
 * Writing is the guarded sequence from the package rules: idempotence, then
 * the lost-update snapshot check, then the target-context check, then a byte
 * backup, then the faithful line rewrite (validated on a staged file), then a
 * read-back of the merged view — a mismatch puts the backup back and reports
 * E_APPLY_FAILED. Writes to one cluster are serialized; reads run at most four
 * at a time.
 *
 * @module @zlink-cloudtech/kube-core/engine
 */

import { randomBytes } from 'node:crypto'
import { chmodSync, renameSync, unlinkSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { KubeActivation } from './activation.ts'
import { BackupStore, BACKUP_KEEP } from './backups.ts'
import { mergeKubeconfigPaths, snapshotFiles, snapshotsMatch, writeTargetOf } from './kubeconfig.ts'
import { DEFAULT_COMMAND_TIMEOUT_MS, resolveKubectl, runKubectl } from './kubectl.ts'
import type {
  KubeApplyResult,
  KubeActivationEffector,
  KubeActivationStatus,
  KubeBackupInfo,
  KubeClusterStatus,
  KubeClusterSummary,
  KubeContextRow,
  KubeContextsResult,
  KubeFileSnapshot,
  KubeRestoreResult,
  KubeSnapshot,
  KubeWarning,
} from './protocol.ts'
import { ClusterStore, KubeError, type KubeClusterRecord } from './store.ts'
import { readCurrentContextFromText, writeCurrentContext } from './writer.ts'

/** Reads allowed to overlap across all clusters. */
const MAX_CONCURRENT_READS = 4

/** Longest kubectl stderr excerpt echoed in an error message. */
const STDERR_LIMIT = 4000

/** File names an app keeps under its data directory. */
export interface KubeDataFileNames {
  /** Cluster registry (default `kube.json`). */
  store?: string
  /** Active-KUBECONFIG state file (default `kube.active`). */
  stateFile?: string
  /** Per-cluster kubeconfig backups directory (default `kube-backups`). */
  backups?: string
  /** Shell profile backups directory (default `kube-profile-backups`). */
  profileBackups?: string
}

/** Absolute locations of every file the engine and its store own. */
export interface KubeDataPaths {
  /** Cluster registry file. */
  store: string
  /** Active-KUBECONFIG state file. */
  stateFile: string
  /** Per-cluster kubeconfig backups directory. */
  backups: string
  /** Shell profile backups directory. */
  profileBackups: string
}

/** Default file names under an app's data directory. */
export const DEFAULT_KUBE_FILE_NAMES: Required<KubeDataFileNames> = {
  store: 'kube.json',
  stateFile: 'kube.active',
  backups: 'kube-backups',
  profileBackups: 'kube-profile-backups',
}

/**
 * Resolve every engine-owned file under one data directory.
 * @param dataDir - the app's data directory (the DSH plugin passes DSH_HOME).
 * @param names - per-file name overrides (the DSH plugin keeps its historical names).
 * @returns absolute file locations.
 */
export function kubeDataPaths(dataDir: string, names: KubeDataFileNames = {}): KubeDataPaths {
  const resolved = { ...DEFAULT_KUBE_FILE_NAMES, ...names }
  return {
    store: join(dataDir, resolved.store),
    stateFile: join(dataDir, resolved.stateFile),
    backups: join(dataDir, resolved.backups),
    profileBackups: join(dataDir, resolved.profileBackups),
  }
}

/** Engine knobs, mirrored from the app config. */
export interface KubeEngineOptions {
  /**
   * The app's data directory. State file, kubeconfig backups and shell
   * profile backups live under it unless overridden one by one below.
   */
  dataDir: string
  /** File names under {@link dataDir}; ignored for any path set explicitly. */
  fileNames?: KubeDataFileNames
  /** `kubectlPath` setting; empty means `kubectl` from PATH. */
  kubectlPath?: string
  /** Ceiling for one kubectl invocation. */
  commandTimeoutMs?: number
  /** Backups kept per cluster. */
  backupKeep?: number
  /** Backup store override (tests). */
  backups?: BackupStore
  /** Home directory used for `~` expansion (tests). */
  home?: string
  /** Shell hook target override; empty auto-detects the shell's startup file. */
  shellProfilePath?: string
  /** Profile backup directory override (tests). */
  profileBackups?: string
  /** Environment used for shell detection and as the Host env projection target (tests). */
  env?: NodeJS.ProcessEnv
  /** Platform used for shell detection (tests). */
  platform?: NodeJS.Platform
  /** Absolute path of the plain-text active KUBECONFIG state file (tests). */
  stateFile?: string
  /** Whether the activation is projected onto this process's env (default false). */
  exportToHost?: boolean
}

/** One cluster read status remembered for the list projection. */
interface ReadCache {
  /** Last known current-context. */
  current?: string
  /** Context names of the last successful read. */
  contexts: string[]
  /** File a switch writes to. */
  writeTarget: string
  /** Read status of the last attempt. */
  status: KubeClusterStatus
}

/** A cluster resolved to its writable merged view. */
interface PreparedCluster {
  /** Merged kubeconfig files, in merge order. */
  merged: string[]
  /** The first merged file (the write target). */
  writeTarget: string
  /** Per-file identity at preparation time. */
  files: KubeFileSnapshot[]
  /** The optimistic-lock snapshot. */
  snapshot: KubeSnapshot
  /** Non-fatal merge warnings. */
  warnings: KubeWarning[]
}

/** Whether a value is a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Truncate kubectl stderr before it reaches an error message. */
function excerpt(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= STDERR_LIMIT) return trimmed
  return trimmed.slice(0, STDERR_LIMIT) + ' …[truncated]'
}

/**
 * Parse one merged `kubectl config view -o json` document.
 * @param stdout - kubectl standard output.
 * @returns the current-context (when set) and the context rows.
 */
export function parseConfigView(stdout: string): { current?: string; contexts: KubeContextRow[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new KubeError('E_KUBECONFIG_UNREADABLE', 'kubectl config view returned output that is not JSON')
  }
  if (!isRecord(parsed)) throw new KubeError('E_KUBECONFIG_UNREADABLE', 'kubectl config view returned an unexpected document')
  const rawCurrent = parsed['current-context']
  const current = typeof rawCurrent === 'string' && rawCurrent.trim() !== '' ? rawCurrent.trim() : undefined
  const contexts: KubeContextRow[] = []
  const rawContexts = parsed.contexts
  if (Array.isArray(rawContexts)) {
    for (const entry of rawContexts) {
      if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name === '') continue
      const context = isRecord(entry.context) ? entry.context : {}
      contexts.push({
        name: entry.name,
        cluster: typeof context.cluster === 'string' ? context.cluster : '',
        user: typeof context.user === 'string' ? context.user : '',
        ...(typeof context.namespace === 'string' && context.namespace !== '' ? { namespace: context.namespace } : {}),
      })
    }
  }
  return { ...(current !== undefined ? { current } : {}), contexts }
}

/**
 * The engine. One instance per plugin apply; every surface (routes, tools,
 * service) forwards here instead of re-implementing an operation.
 */
export class KubeEngine {
  /** The registration store this engine reads. */
  readonly store: ClusterStore

  /** The backup store used by apply/restore. */
  readonly backups: BackupStore

  /** `kubectlPath` setting. */
  private kubectlPath: string

  /** Ceiling for one kubectl invocation. */
  private commandTimeoutMs: number

  /** Backups kept per cluster. */
  private backupKeep: number

  /** The single terminal activation. */
  readonly activation: KubeActivation

  /** Home directory used for `~` expansion. */
  private readonly home: string | undefined

  /** Last read state per cluster (list projection only; never the truth). */
  private readonly cache = new Map<string, ReadCache>()

  /** Tail of the write chain of each cluster. */
  private readonly writeLocks = new Map<string, Promise<unknown>>()

  /** In-flight operations, aborted when the plugin unloads. */
  private readonly inflight = new Set<AbortController>()

  /** Reads currently executing. */
  private activeReads = 0

  /** Waiters for a read slot. */
  private readonly readQueue: Array<() => void> = []

  /**
   * @param store - the cluster registration store.
   * @param options - kubectl path, ceilings and test seams.
   */
  constructor(store: ClusterStore, options: KubeEngineOptions) {
    const paths = kubeDataPaths(options.dataDir, options.fileNames)
    this.store = store
    this.backups = options.backups ?? new BackupStore(paths.backups)
    this.kubectlPath = options.kubectlPath ?? ''
    this.commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    this.backupKeep = options.backupKeep ?? BACKUP_KEEP
    this.home = options.home
    this.activation = new KubeActivation(store, {
      home: options.home ?? homedir(),
      env: options.env ?? process.env,
      platform: options.platform ?? process.platform,
      profileBackups: options.profileBackups ?? paths.profileBackups,
      shellProfilePath: options.shellProfilePath ?? '',
      stateFile: options.stateFile ?? paths.stateFile,
      exportToHost: options.exportToHost ?? false,
    })
  }

  /** Apply a (volatile) config change without remounting the plugin. */
  setOptions(options: { kubectlPath?: string; commandTimeoutMs?: number; backupKeep?: number; shellProfilePath?: string; exportToHost?: boolean }): void {
    if (options.kubectlPath !== undefined) this.kubectlPath = options.kubectlPath
    if (options.commandTimeoutMs !== undefined) this.commandTimeoutMs = options.commandTimeoutMs
    if (options.backupKeep !== undefined) this.backupKeep = options.backupKeep
    if (options.shellProfilePath !== undefined || options.exportToHost !== undefined) {
      this.activation.setOptions({
        ...(options.shellProfilePath !== undefined ? { shellProfilePath: options.shellProfilePath } : {}),
        ...(options.exportToHost !== undefined ? { exportToHost: options.exportToHost } : {}),
      })
    }
  }

  /** The terminal activation state, optionally previewing one cluster's files. */
  activationStatus(clusterId?: string): Promise<KubeActivationStatus> {
    return this.activation.status(clusterId)
  }

  /** Activate one cluster in the terminal profile (or record a manual activation). */
  activate(id: string, options: { effector?: KubeActivationEffector; snapshot?: KubeFileSnapshot } = {}): Promise<KubeActivationStatus> {
    return this.activation.activate(id, options)
  }

  /** Remove the terminal activation. */
  deactivate(snapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return this.activation.deactivate(snapshot)
  }

  /** Install or update the one-time shell hook (optionally migrating a legacy block). */
  installHook(snapshot?: KubeFileSnapshot, legacySnapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return this.activation.installHook(snapshot, legacySnapshot)
  }

  /** Remove the one-time shell hook. */
  uninstallHook(snapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return this.activation.uninstallHook(snapshot)
  }

  /** Re-derive the state file and Host env projections from the activation record. */
  syncProjection(): Promise<void> {
    return this.activation.syncProjection()
  }

  /** Restore the Host environment without touching the record (plugin disabled). */
  restoreHostEnv(): void {
    this.activation.restoreHostEnv()
  }
  // ---------------------------------------------------------------- list

  /** Registered clusters with their last read state; never runs kubectl. */
  list(): KubeClusterSummary[] {
    return this.store.list().map(record => this.summarize(record))
  }

  /** One registered cluster with its last read state, or undefined. */
  find(id: string): KubeClusterSummary | undefined {
    const record = this.store.find(id)
    return record === undefined ? undefined : this.summarize(record)
  }

  /** Context names from the last successful read of a cluster. */
  cachedContexts(id: string): string[] {
    return [...(this.cache.get(id)?.contexts ?? [])]
  }

  /** Forget everything learned about one cluster (delete or path change). */
  dropCache(id: string): void {
    this.cache.delete(id)
  }

  /** Abort in-flight work and drop caches (plugin unload). */
  dispose(): void {
    for (const controller of this.inflight) {
      try { controller.abort() } catch { /* already aborted */ }
    }
    this.inflight.clear()
    this.cache.clear()
    this.readQueue.splice(0)
    this.activation.dispose()
  }

  // ---------------------------------------------------------------- read

  /**
   * Read one cluster's merged view: current-context, contexts, write target and snapshot.
   * @param id - cluster id.
   * @returns the merged view plus the registration summary.
   */
  async read(id: string): Promise<KubeContextsResult> {
    const record = this.requireCluster(id)
    const controller = this.beginOperation()
    try {
      await this.acquireRead()
      try {
        return await this.readCluster(record, controller.signal)
      } finally {
        this.releaseRead()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const code = error instanceof KubeError ? error.code : undefined
      this.cache.set(record.id, {
        contexts: [],
        writeTarget: '',
        status: { kind: 'error', message, ...(code !== undefined ? { code } : {}) },
      })
      throw error
    } finally {
      this.inflight.delete(controller)
    }
  }

  /**
   * Switch the current-context of one cluster.
   * @param id - cluster id.
   * @param context - target context name (must exist in the merged view).
   * @param expected - the snapshot the client read before showing the button.
   * @returns the previous and new current-context plus the backup taken.
   */
  async apply(id: string, context: string, expected?: KubeSnapshot): Promise<KubeApplyResult> {
    const record = this.requireCluster(id)
    const target = context.trim()
    if (target === '') throw new KubeError('E_INVALID_INPUT', 'context name is required')
    return this.withWriteLock(id, async () => {
      const controller = this.beginOperation()
      try {
        await this.activation.assertEffective(id)
        const prepared = await this.prepare(record)
        this.assertFresh(prepared, expected)
        const bin = resolveKubectl(this.kubectlPath)
        const view = await this.readView(prepared.merged, bin, controller.signal)
        if (!view.contexts.some(row => row.name === target)) {
          throw new KubeError('E_CONTEXT_NOT_FOUND', `context '${target}' is not in this cluster's kubeconfig`)
        }
        if (view.current === target) {
          // Idempotent: nothing to write and nothing to back up.
          this.cache.delete(record.id)
          return { previous: target, current: target, backupId: '' }
        }
        let original: Buffer
        try {
          original = await readFile(prepared.writeTarget)
        } catch {
          throw new KubeError('E_APPLY_FAILED', 'the kubeconfig write target cannot be read; check its path and permissions')
        }
        const backup = await this.backups.createBackup(record.id, original)
        try {
          await writeCurrentContext({
            file: prepared.writeTarget,
            context: target,
            bin,
            timeoutMs: this.commandTimeoutMs,
            signal: controller.signal,
          })
        } catch (error) {
          await this.restoreBytes(prepared.writeTarget, original)
          throw error instanceof KubeError
            ? error
            : new KubeError('E_APPLY_FAILED', error instanceof Error ? error.message : String(error))
        }
        const readBack = await runKubectl({
          bin,
          args: ['config', 'current-context'],
          kubeconfig: prepared.merged,
          timeoutMs: this.commandTimeoutMs,
          signal: controller.signal,
        })
        const observed = readBack.code === 0 ? readBack.stdout.trim() : ''
        if (observed !== target) {
          await this.restoreBytes(prepared.writeTarget, original)
          const detail = readBack.code !== 0
            ? excerpt(readBack.stderr) || `kubectl exited ${readBack.code}`
            : `the merged view reports '${observed}' instead`
          throw new KubeError('E_APPLY_FAILED', `read-back mismatch after the switch: ${detail}`)
        }
        await this.backups.prune(record.id, this.backupKeep)
        this.cache.delete(record.id)
        return {
          ...(view.current !== undefined ? { previous: view.current } : {}),
          current: target,
          backupId: backup.id,
        }
      } finally {
        this.inflight.delete(controller)
      }
    })
  }

  /**
   * Switch context without an optimistic-lock snapshot (the `dshKube` service face).
   * @param id - cluster id.
   * @param name - target context name.
   * @returns the previous and current context.
   */
  async useContext(id: string, name: string): Promise<{ previous?: string; current: string }> {
    const result = await this.apply(id, name)
    return {
      ...(result.previous !== undefined ? { previous: result.previous } : {}),
      current: result.current,
    }
  }

  /** List a cluster's backups, newest first. */
  async backupsOf(id: string): Promise<KubeBackupInfo[]> {
    this.requireCluster(id)
    return this.backups.listBackups(id)
  }

  /**
   * Restore one backup over the write target and verify the merged view.
   * @param id - cluster id.
   * @param backupId - backup to restore; the newest when omitted.
   * @param expected - the snapshot the client read before showing the button.
   * @returns the current-context after the restore (undefined when the backup had none).
   */
  async restore(id: string, backupId?: string, expected?: KubeSnapshot): Promise<KubeRestoreResult> {
    const record = this.requireCluster(id)
    return this.withWriteLock(id, async () => {
      const controller = this.beginOperation()
      try {
        await this.activation.assertEffective(id)
        const prepared = await this.prepare(record)
        this.assertFresh(prepared, expected)
        const backups = await this.backups.listBackups(record.id)
        const target = backupId ?? backups[0]?.id
        if (target === undefined) throw new KubeError('E_RESTORE_FAILED', 'no backup is available for this cluster')
        const content = await this.backups.readBackup(record.id, target)
        const desired = readCurrentContextFromText(content.toString('utf8'))
        try {
          await this.replaceBytes(prepared.writeTarget, content)
        } catch {
          throw new KubeError('E_RESTORE_FAILED', 'could not write the backup back to the kubeconfig; the backup was kept')
        }
        const bin = resolveKubectl(this.kubectlPath)
        if (desired === undefined) {
          const view = await runKubectl({
            bin,
            args: ['config', 'view', '-o', 'json'],
            kubeconfig: prepared.merged,
            timeoutMs: this.commandTimeoutMs,
            signal: controller.signal,
          })
          if (view.code !== 0) {
            throw new KubeError('E_RESTORE_FAILED', `the restored kubeconfig no longer parses: ${excerpt(view.stderr) || `kubectl exited ${view.code}`}`)
          }
          this.cache.delete(record.id)
          return {}
        }
        const readBack = await runKubectl({
          bin,
          args: ['config', 'current-context'],
          kubeconfig: prepared.merged,
          timeoutMs: this.commandTimeoutMs,
          signal: controller.signal,
        })
        const observed = readBack.code === 0 ? readBack.stdout.trim() : ''
        if (observed !== desired) {
          throw new KubeError('E_RESTORE_FAILED', `read-back mismatch after the restore: the merged view reports '${observed}'; the backup was kept`)
        }
        this.cache.delete(record.id)
        return { current: desired }
      } finally {
        this.inflight.delete(controller)
      }
    })
  }

  // ------------------------------------------------------------- internals

  /** Read one cluster (caller already holds a read slot). */
  private async readCluster(record: KubeClusterRecord, signal: AbortSignal): Promise<KubeContextsResult> {
    const prepared = await this.prepare(record)
    const bin = resolveKubectl(this.kubectlPath)
    const view = await this.readView(prepared.merged, bin, signal)
    this.cache.set(record.id, {
      ...(view.current !== undefined ? { current: view.current } : {}),
      contexts: view.contexts.map(row => row.name),
      writeTarget: prepared.writeTarget,
      status: { kind: 'ok' },
    })
    return {
      cluster: this.summarize(record),
      active: this.store.activation()?.clusterId === record.id,
      ...(view.current !== undefined ? { current: view.current } : {}),
      contexts: view.contexts,
      writeTarget: prepared.writeTarget,
      snapshot: prepared.snapshot,
      warnings: prepared.warnings,
    }
  }

  /** Resolve a cluster to its merged view and snapshot. */
  private async prepare(record: KubeClusterRecord): Promise<PreparedCluster> {
    const merge = await mergeKubeconfigPaths(record.kubeconfigPaths, this.home)
    const writeTarget = writeTargetOf(merge.files)
    if (writeTarget === undefined) {
      throw new KubeError('E_NO_KUBECONFIG', 'no kubeconfig file could be resolved for this cluster; check its registered paths in the panel')
    }
    const files = await snapshotFiles(merge.files)
    return {
      merged: merge.files,
      writeTarget,
      files,
      snapshot: { writeTarget, files },
      warnings: merge.warnings,
    }
  }

  /** Ask kubectl for the merged document (one call, never `--raw`). */
  private async readView(merged: readonly string[], bin: string, signal: AbortSignal): Promise<{ current?: string; contexts: KubeContextRow[] }> {
    const result = await runKubectl({
      bin,
      args: ['config', 'view', '-o', 'json'],
      kubeconfig: merged,
      timeoutMs: this.commandTimeoutMs,
      signal,
    })
    if (result.code !== 0) {
      throw new KubeError('E_KUBECONFIG_UNREADABLE', `kubectl could not read the kubeconfig: ${excerpt(result.stderr) || `kubectl exited ${result.code}`}`)
    }
    return parseConfigView(result.stdout)
  }

  /** Enforce the lost-update guard against the freshly taken snapshot. */
  private assertFresh(prepared: PreparedCluster, expected: KubeSnapshot | undefined): void {
    if (expected === undefined) return
    if (!snapshotsMatch(expected, prepared.snapshot)) {
      throw new KubeError('E_STALE_FILE', 'the kubeconfig changed on disk since it was read; refresh and retry')
    }
  }

  /** Project a stored record plus its cached read state. */
  private summarize(record: KubeClusterRecord): KubeClusterSummary {
    const cached = this.cache.get(record.id)
    return {
      id: record.id,
      name: record.name,
      kubeconfigPaths: [...record.kubeconfigPaths],
      ...(record.description !== undefined ? { description: record.description } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      active: this.store.activation()?.clusterId === record.id,
      ...(cached === undefined
        ? {}
        : {
            status: cached.status,
            ...(cached.current !== undefined ? { currentContext: cached.current } : {}),
            contextCount: cached.contexts.length,
            ...(cached.writeTarget !== '' ? { writeTarget: cached.writeTarget } : {}),
          }),
    }
  }

  /** Throw when the id is not registered. */
  private requireCluster(id: string): KubeClusterRecord {
    const record = this.store.find(id)
    if (record === undefined) throw new KubeError('E_CLUSTER_REMOVED', `cluster '${id}' is not registered`)
    return record
  }

  /** Track one cancellable operation. */
  private beginOperation(): AbortController {
    const controller = new AbortController()
    this.inflight.add(controller)
    return controller
  }

  /** Serialize writes against one cluster; other clusters stay independent. */
  private async withWriteLock<T>(id: string, run: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(id) ?? Promise.resolve()
    let release = (): void => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const tail = previous.then(() => gate)
    this.writeLocks.set(id, tail)
    await previous.catch(() => undefined)
    try {
      return await run()
    } finally {
      release()
      if (this.writeLocks.get(id) === tail) this.writeLocks.delete(id)
    }
  }

  /** Take one of the four read slots. */
  private acquireRead(): Promise<void> {
    if (this.activeReads < MAX_CONCURRENT_READS) {
      this.activeReads += 1
      return Promise.resolve()
    }
    return new Promise<void>(resolve => { this.readQueue.push(resolve) })
  }

  /** Release a read slot, handing it straight to the next waiter when there is one. */
  private releaseRead(): void {
    const next = this.readQueue.shift()
    if (next !== undefined) {
      next()
      return
    }
    this.activeReads = Math.max(0, this.activeReads - 1)
  }

  /** Atomically put the original bytes back after a failed write. */
  private async restoreBytes(file: string, content: Buffer): Promise<void> {
    try {
      await this.replaceBytes(file, content)
    } catch {
      // The failure that triggered the rollback is what the caller reports;
      // the backup file still holds the original bytes.
    }
  }

  /** Write bytes through a same-directory 0600 temporary file plus rename. */
  private async replaceBytes(file: string, content: Buffer): Promise<void> {
    // Keep the mode the target already had, so a rollback or an undo does not
    // silently narrow the permissions the user chose for their kubeconfig.
    let mode = 0o600
    try {
      mode = (await stat(file)).mode & 0o777
    } catch {
      // A missing target takes the owner-only default.
    }
    const tmp = join(dirname(file), `.${basename(file)}.dsh-kube-${process.pid}-${randomBytes(4).toString('hex')}.bak`)
    try {
      await writeFile(tmp, content, { mode: 0o600 })
      try { chmodSync(tmp, mode) } catch { /* best effort */ }
      renameSync(tmp, file)
    } catch (error) {
      try { unlinkSync(tmp) } catch { /* best effort */ }
      throw error
    }
  }
}