/**
 * KubeActivation: the single terminal activation, its projections and the
 * verification logic the panel, the engine and the routes share.
 *
 * The store records which cluster is active and which files it exports. The
 * record is projected onto (1) the Host process.env KUBECONFIG so the next
 * child process an agent spawns inherits it, (2) the plain-text state file
 * $DSH_HOME/dsh-kube.active, and (3) an optional one-time shell hook in
 * ~/.zshenv (or bashrc / fish config) that reads the state file. Activating
 * and deactivating never rewrite a shell profile; only installing, updating
 * or removing the hook does, and only on an explicit user click.
 *
 * @module @zlink-cloudtech/kube-core/activation
 */

import { delimiter } from 'node:path'
import type {
  KubeActivationDrift,
  KubeActivationStatus,
  KubeFileSnapshot,
  KubeHookStatus,
  KubeLegacyBlock,
} from './protocol.ts'
import { mergeKubeconfigPaths } from './kubeconfig.ts'
import type { KubeClusterRecord, ClusterStore, KubeActivationRecord } from './store.ts'
import { KubeError } from './store.ts'
import {
  detectEol,
  findExistingKubeconfigLine,
  profileSnapshotMatches,
  readProfileFile,
  removeBlock,
  removeHook,
  renderHook,
  resolveHookTarget,
  resolveProfile,
  scanBlocks,
  scanHooks,
  spliceHook,
  writeProfileAtomic,
  type HookTargetInfo,
  type ProfileFile,
  type ResolveProfileOptions,
} from './profile.ts'
import { HostEnv } from './host-env.ts'
import { clearState, readState, writeState } from './state-file.ts'

/** Construction options for a KubeActivation. */
export interface KubeActivationOptions {
  /** Home directory used for ~ expansion and hook detection. */
  home: string
  /** Environment used for SHELL / ZDOTDIR / XDG_CONFIG_HOME and as the Host env target. */
  env: NodeJS.ProcessEnv
  /** Platform used for shell detection. */
  platform: NodeJS.Platform
  /** Directory that receives pre-write profile backups. */
  profileBackups: string
  /** Shell profile setting; empty auto-detects. It overrides the hook target. */
  shellProfilePath?: string
  /** Absolute path of the plain-text active KUBECONFIG state file. */
  stateFile: string
  /** Whether the activation is projected onto the Host process.env (default true). */
  exportToHost?: boolean
}

/** Compare two path lists. */
function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

/** The single activation engine. */
export class KubeActivation {
  private readonly store: ClusterStore
  private readonly options: KubeActivationOptions
  private shellProfilePath: string
  private exportToHost: boolean
  private readonly hostEnv: HostEnv
  private chain: Promise<unknown> = Promise.resolve()

  constructor(store: ClusterStore, options: KubeActivationOptions) {
    this.store = store
    this.options = options
    this.shellProfilePath = options.shellProfilePath ?? ''
    this.exportToHost = options.exportToHost ?? true
    this.hostEnv = new HostEnv(options.env)
  }

  /** Apply a volatile config change without remounting. */
  setOptions(options: { shellProfilePath?: string; exportToHost?: boolean }): void {
    if (options.shellProfilePath !== undefined) this.shellProfilePath = options.shellProfilePath
    if (options.exportToHost !== undefined) this.exportToHost = options.exportToHost
  }

  /** Serialize activation/deactivation and hook edits. */
  private async withLock<T>(run: () => Promise<T>): Promise<T> {
    const previous = this.chain
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    this.chain = previous.then(() => gate)
    await previous.catch(() => undefined)
    try {
      return await run()
    } finally {
      release()
    }
  }

  private profileOptions(): ResolveProfileOptions {
    return {
      configuredPath: this.shellProfilePath,
      home: this.options.home,
      env: this.options.env,
      platform: this.options.platform,
    }
  }

  /** Resolve a cluster's merged file list without failing on missing paths. */
  private async resolveFiles(cluster: KubeClusterRecord): Promise<{ files: string[]; warnings: KubeActivationStatus['warnings'] }> {
    const merge = await mergeKubeconfigPaths(cluster.kubeconfigPaths, this.options.home)
    return { files: merge.files, warnings: merge.warnings }
  }

  /** The hook block's current state against the expected rendering. */
  private async hookStatus(): Promise<KubeHookStatus> {
    let target: HookTargetInfo | undefined
    try {
      target = await resolveHookTarget(this.profileOptions())
    } catch {
      target = undefined
    }
    if (target === undefined) return { state: 'unsupported' }
    let preview: string | undefined
    try {
      preview = renderHook({ shell: target.shell, statePath: this.options.stateFile, eol: '\n' })
    } catch {
      preview = undefined
    }
    const base = {
      path: target.path,
      target: target.target,
      shell: target.shell,
      source: target.source,
      exists: target.exists,
      writable: target.writable,
      ...(preview !== undefined ? { preview } : {}),
    }
    if (!target.exists) return { ...base, state: 'missing' }
    if (!target.readable) return { ...base, state: 'ambiguous', error: 'the hook file cannot be read' }
    let file: ProfileFile
    try {
      file = await readProfileFile(target.target)
    } catch (error) {
      return { ...base, state: 'ambiguous', error: error instanceof Error ? error.message : 'the hook file cannot be read' }
    }
    const scan = scanHooks(file.text)
    const legacyBlocks = scanBlocks(file.text).blocks
    const line = findExistingKubeconfigLine(file.text, [...legacyBlocks, ...scan.hooks])
    const extra = {
      snapshot: file.snapshot,
      ...(line !== undefined ? { existingKubeconfigLine: line } : {}),
    }
    if (scan.malformed || scan.hooks.length > 1) {
      return { ...base, state: 'ambiguous', ...extra, error: 'the dsh-kube hook block is malformed or duplicated' }
    }
    if (scan.hooks.length === 0) return { ...base, state: 'missing', ...extra }
    const expected = renderHook({ shell: target.shell, statePath: this.options.stateFile, eol: detectEol(file.text) })
    return { ...base, state: scan.hooks[0]!.text === expected ? 'installed' : 'outdated', ...extra }
  }

  /** A legacy export block still present in a profile, when any. */
  private async readLegacy(record: KubeActivationRecord | undefined): Promise<KubeLegacyBlock | undefined> {
    const candidates: string[] = []
    if (record?.effector === 'shell-profile' && record.profilePath !== undefined) {
      candidates.push(record.profilePath)
    } else {
      const profile = await resolveProfile(this.profileOptions())
      if (profile !== undefined && profile.exists) candidates.push(profile.target)
    }
    for (const path of candidates) {
      try {
        const file = await readProfileFile(path)
        const scan = scanBlocks(file.text)
        if (scan.malformed || scan.blocks.length > 0) {
          const block = scan.blocks[0]
          return {
            path: file.snapshot.path,
            snapshot: file.snapshot,
            ...(block?.clusterId !== undefined ? { clusterId: block.clusterId } : {}),
          }
        }
      } catch {
        // Missing or unreadable: there is no legacy block to migrate.
      }
    }
    return undefined
  }

  /** Build the activation status, optionally previewing one cluster's files. */
  async status(clusterId?: string): Promise<KubeActivationStatus> {
    const record = this.store.activation()
    const previewId = clusterId ?? record?.clusterId
    let previewFiles: string[] | undefined
    let warnings: KubeActivationStatus['warnings']
    let previewError: KubeError | undefined
    if (previewId !== undefined) {
      const cluster = this.store.find(previewId)
      if (cluster !== undefined) {
        try {
          const resolved = await this.resolveFiles(cluster)
          previewFiles = resolved.files
          warnings = resolved.warnings
        } catch (error) {
          previewError = error instanceof KubeError ? error : new KubeError('E_KUBECONFIG_UNREADABLE', 'the kubeconfig paths cannot be resolved')
        }
      }
    }

    let effective = false
    let drift: KubeActivationDrift | undefined
    if (record !== undefined) {
      const cluster = this.store.find(record.clusterId)
      if (cluster === undefined) {
        drift = 'cluster-missing'
      } else {
        let files = previewId === record.clusterId ? previewFiles : undefined
        if (files === undefined) {
          try {
            files = (await this.resolveFiles(cluster)).files
          } catch {
            files = undefined
          }
        }
        if (files !== undefined) {
          if (sameStrings(files, record.files)) effective = true
          else drift = 'files-changed'
        }
      }
    }

    const hook = await this.hookStatus()
    const legacy = await this.readLegacy(record)
    const exportValue = previewFiles !== undefined && previewFiles.length > 0 ? previewFiles.join(delimiter) : undefined
    return {
      active: record !== undefined,
      effective,
      ...(record !== undefined ? { clusterId: record.clusterId } : {}),
      ...(record !== undefined && this.store.find(record.clusterId) !== undefined
        ? { clusterName: this.store.find(record.clusterId)!.name }
        : {}),
      ...(record !== undefined ? { effector: record.effector } : {}),
      ...(previewFiles !== undefined ? { files: previewFiles } : {}),
      ...(exportValue !== undefined ? { exportValue } : {}),
      ...(drift !== undefined ? { drift } : {}),
      ...(warnings !== undefined && warnings.length > 0 ? { warnings } : {}),
      ...(previewError !== undefined ? { previewError: previewError.message } : {}),
      hostEnv: {
        enabled: this.exportToHost,
        applied: record !== undefined && this.options.env.KUBECONFIG === record.files.join(delimiter),
      },
      hook,
      ...(legacy !== undefined ? { legacy } : {}),
    } as KubeActivationStatus
  }

  /** Throw when the cluster cannot switch contexts because it is not effective. */
  async assertEffective(id: string): Promise<void> {
    const status = await this.status(id)
    if (!status.active || status.clusterId !== id) {
      throw new KubeError('E_CLUSTER_NOT_ACTIVE', 'this cluster is not activated in the terminal; activate it first')
    }
    if (!status.effective) {
      throw new KubeError('E_ACTIVATION_DRIFT', 'the terminal activation is not effective (' + (status.drift ?? 'unknown') + '); repair or reactivate it first')
    }
  }

  /** Whether the cluster is the active, effective terminal activation. */
  async isEffective(id: string): Promise<boolean> {
    const status = await this.status(id)
    return status.active && status.effective && status.clusterId === id
  }

  /**
   * Activate one cluster: write the state file, record the activation, then
   * project the value onto the Host environment.
   */
  async activate(id: string, _options: { effector?: unknown; snapshot?: KubeFileSnapshot } = {}): Promise<KubeActivationStatus> {
    return await this.withLock(async () => {
      const cluster = this.store.find(id)
      if (cluster === undefined) throw new KubeError('E_CLUSTER_REMOVED', 'cluster ' + id + ' is not registered')
      const resolved = await this.resolveFiles(cluster)
      if (resolved.files.length === 0) {
        throw new KubeError('E_NO_KUBECONFIG', 'no kubeconfig file could be resolved for this cluster')
      }
      const previousState = readState(this.options.stateFile)
      try {
        writeState(this.options.stateFile, resolved.files)
      } catch (error) {
        throw new KubeError('E_ACTIVATION_FAILED', 'the active KUBECONFIG state file could not be written: ' + (error instanceof Error ? error.message : String(error)))
      }
      const record: KubeActivationRecord = {
        clusterId: cluster.id,
        effector: 'manual',
        files: [...resolved.files],
        activatedAt: Date.now(),
      }
      try {
        this.store.setActivation(record)
      } catch (error) {
        try {
          if (previousState === undefined) clearState(this.options.stateFile)
          else writeState(this.options.stateFile, previousState.split(delimiter))
        } catch {
          // The activation record was not changed; the state file stays the best effort.
        }
        throw new KubeError('E_ACTIVATION_FAILED', 'the activation could not be saved: ' + (error instanceof Error ? error.message : String(error)))
      }
      if (this.exportToHost) this.hostEnv.apply(resolved.files.join(delimiter))
      else this.hostEnv.restore()
      return await this.status(id)
    })
  }

  /** Remove a legacy export block from its recorded profile (migration / deactivate). */
  private async removeLegacyBlock(snapshot: KubeFileSnapshot): Promise<void> {
    let file: ProfileFile
    try {
      file = await readProfileFile(snapshot.path)
    } catch (error) {
      if (error instanceof KubeError && error.code === 'E_PROFILE_NOT_FOUND') return
      throw error
    }
    if (!profileSnapshotMatches(snapshot, file.snapshot)) {
      throw new KubeError('E_STALE_FILE', 'the shell profile changed since it was read; refresh and retry')
    }
    const scan = scanBlocks(file.text)
    if (scan.malformed) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains a malformed dsh-kube block; fix it by hand first')
    if (scan.blocks.length > 1) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains more than one dsh-kube block; fix it by hand first')
    if (scan.blocks.length === 0) return
    const next = removeBlock(file.text)
    await writeProfileAtomic({ target: snapshot.path, text: next, mode: file.mode, backupDir: this.options.profileBackups })
  }

  /**
   * Remove the activation. A legacy shell-profile record still removes its
   * export block; everything else is a plain clear of record, state and env.
   */
  async deactivate(snapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return await this.withLock(async () => {
      const current = this.store.activation()
      if (current === undefined) {
        // Orphan legacy block cleanup, as before: only when a snapshot is given.
        if (snapshot !== undefined) await this.removeLegacyBlock(snapshot)
        clearState(this.options.stateFile)
        this.hostEnv.restore()
        return await this.status()
      }
      if (current.effector === 'shell-profile') {
        const profilePath = current.profilePath
        if (profilePath !== undefined) {
          let file: ProfileFile | undefined
          try {
            file = await readProfileFile(profilePath)
          } catch (error) {
            if (!(error instanceof KubeError && error.code === 'E_PROFILE_NOT_FOUND')) throw error
          }
          if (file !== undefined) {
            if (!profileSnapshotMatches(snapshot, file.snapshot)) {
              throw new KubeError('E_STALE_FILE', 'the shell profile changed since it was read; refresh and retry')
            }
            const scan = scanBlocks(file.text)
            if (scan.malformed) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains a malformed dsh-kube block; fix it by hand first')
            if (scan.blocks.length > 1) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains more than one dsh-kube block; fix it by hand first')
            if (scan.blocks.length === 1) {
              const next = removeBlock(file.text)
              try {
                await writeProfileAtomic({ target: profilePath, text: next, mode: file.mode, backupDir: this.options.profileBackups })
              } catch (error) {
                if (error instanceof KubeError && error.code === 'E_PROFILE_WRITE_FAILED') {
                  try {
                    await writeProfileAtomic({ target: profilePath, text: file.text, mode: file.mode, backupDir: this.options.profileBackups })
                  } catch {
                    // The backup keeps the content recoverable.
                  }
                  throw new KubeError('E_ACTIVATION_FAILED', 'the terminal block could not be removed cleanly; the profile was restored')
                }
                throw error
              }
            }
          }
        }
      }
      this.store.clearActivation()
      clearState(this.options.stateFile)
      this.hostEnv.restore()
      return await this.status()
    })
  }

  /**
   * Install (or update) the one-time shell hook and, when a legacy snapshot is
   * given, remove the old export block afterwards.
   */
  async installHook(snapshot?: KubeFileSnapshot, legacySnapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return await this.withLock(async () => {
      const target = await resolveHookTarget(this.profileOptions())
      if (target === undefined) {
        throw new KubeError('E_PROFILE_UNSUPPORTED', 'no supported shell hook target is available; set shellProfilePath or rely on exportToHost')
      }
      if (target.exists) {
        if (!target.readable) throw new KubeError('E_PROFILE_UNREADABLE', 'the shell hook file cannot be read; check its permissions')
        if (!target.writable) throw new KubeError('E_PROFILE_WRITE_FAILED', 'the shell hook file is read-only; check its permissions')
        const file = await readProfileFile(target.target)
        if (!profileSnapshotMatches(snapshot, file.snapshot)) {
          throw new KubeError('E_STALE_FILE', 'the shell hook file changed since it was read; refresh and retry')
        }
        const eol = detectEol(file.text)
        const block = renderHook({ shell: target.shell, statePath: this.options.stateFile, eol })
        const next = spliceHook(file.text, block, eol)
        if (next !== file.text) {
          await writeProfileAtomic({ target: target.target, text: next, mode: file.mode, backupDir: this.options.profileBackups })
        }
      } else {
        if (snapshot !== undefined) {
          throw new KubeError('E_STALE_FILE', 'the shell hook file disappeared since it was read; refresh and retry')
        }
        if (!target.writable) throw new KubeError('E_PROFILE_WRITE_FAILED', 'the shell hook file cannot be created; check the directory permissions')
        const block = renderHook({ shell: target.shell, statePath: this.options.stateFile, eol: '\n' })
        await writeProfileAtomic({ target: target.target, text: block, mode: 0o644, backupDir: this.options.profileBackups, createIfMissing: true })
      }
      if (legacySnapshot !== undefined) await this.removeLegacyBlock(legacySnapshot)
      return await this.status()
    })
  }

  /** Remove the one-time shell hook block from its target file. */
  async uninstallHook(snapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return await this.withLock(async () => {
      const target = await resolveHookTarget(this.profileOptions())
      if (target === undefined) throw new KubeError('E_PROFILE_UNSUPPORTED', 'no supported shell hook target is available')
      if (!target.exists) return await this.status()
      const file = await readProfileFile(target.target)
      if (!profileSnapshotMatches(snapshot, file.snapshot)) {
        throw new KubeError('E_STALE_FILE', 'the shell hook file changed since it was read; refresh and retry')
      }
      const next = removeHook(file.text)
      if (next !== file.text) {
        await writeProfileAtomic({ target: target.target, text: next, mode: file.mode, backupDir: this.options.profileBackups })
      }
      return await this.status()
    })
  }

  /**
   * Re-derive the projections from the activation record: rewrite the state
   * file, then apply or restore the Host environment. Called at startup and
   * after a volatile config change.
   */
  async syncProjection(): Promise<void> {
    return await this.withLock(async () => {
      const record = this.store.activation()
      if (record === undefined) {
        clearState(this.options.stateFile)
        this.hostEnv.restore()
        return
      }
      try {
        writeState(this.options.stateFile, record.files)
      } catch (error) {
        throw new KubeError('E_ACTIVATION_FAILED', 'the active KUBECONFIG state file could not be written: ' + (error instanceof Error ? error.message : String(error)))
      }
      if (this.exportToHost) this.hostEnv.apply(record.files.join(delimiter))
      else this.hostEnv.restore()
    })
  }

  /** Restore the Host environment without touching the record (plugin disabled). */
  restoreHostEnv(): void {
    this.hostEnv.restore()
  }

  /** Restore the Host environment on plugin unload. */
  dispose(): void {
    this.hostEnv.restore()
  }
}
