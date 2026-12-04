/**
 * KubeActivation: the single terminal activation, its shell-profile side
 * effect, and the verification/drift logic the panel, the engine and the
 * routes share.
 *
 * The store records which cluster is active; this class projects that record
 * onto the configured shell profile (one managed KUBECONFIG block) and verifies
 * the projection on every read. A manual activation records the intent without
 * touching any file, so a platform without a writable profile (or a user who
 * manages KUBECONFIG elsewhere) can still use the panel. apply/restore are
 * gated on an effective activation.
 *
 * @module @zlink-cloudtech/dsh-kube/activation
 */

import { delimiter } from 'node:path'
import type {
  KubeActivationEffector,
  KubeActivationDrift,
  KubeActivationStatus,
  KubeFileSnapshot,
  KubeProfileInfo,
  KubeShellKind,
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
  renderBlock,
  renderExportLine,
  resolveProfile,
  scanBlocks,
  shellProfileSupported,
  spliceBlock,
  writeProfileAtomic,
  type BlockScan,
  type ProfileFile,
  type ResolveProfileOptions,
} from './profile.ts'

/** Construction options for a KubeActivation. */
export interface KubeActivationOptions {
  /** Home directory used for ~ expansion and profile detection. */
  home: string
  /** Environment used for SHELL / ZDOTDIR / XDG_CONFIG_HOME. */
  env: NodeJS.ProcessEnv
  /** Platform used for PowerShell support and path delimiter. */
  platform: NodeJS.Platform
  /** Directory that receives pre-write profile backups. */
  profileBackups: string
  /** Shell profile setting; empty means auto-detect. */
  shellProfilePath?: string
}

/** Returned by the internal status builder. */
interface ActivationRead {
  /** Resolved configured/detected profile. */
  profile?: KubeProfileInfo
  /** The profile file when it could be read. */
  file?: ProfileFile
  /** Why the file could not be read. */
  profileError?: KubeError
  /** The managed blocks found in the profile. */
  scan?: BlockScan
}

/** Compare two path lists. */
function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

/** Trim a string array without changing order. */
function cleanStrings(values: readonly string[]): string[] {
  return values.map(value => value.trim()).filter(value => value !== '')
}

/** The single activation engine. */
export class KubeActivation {
  private readonly store: ClusterStore
  private readonly options: KubeActivationOptions
  private shellProfilePath: string
  private chain: Promise<unknown> = Promise.resolve()

  constructor(store: ClusterStore, options: KubeActivationOptions) {
    this.store = store
    this.options = options
    this.shellProfilePath = options.shellProfilePath ?? ''
  }

  /** Apply a volatile shellProfilePath change without remounting. */
  setOptions(options: { shellProfilePath?: string }): void {
    if (options.shellProfilePath !== undefined) this.shellProfilePath = options.shellProfilePath
  }

  /** Serialize activation/deactivation profile edits. */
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

  /** Resolve and read the configured profile, reporting instead of throwing. */
  private async readProfile(): Promise<ActivationRead> {
    const profile = await resolveProfile(this.profileOptions())
    if (profile === undefined || !profile.exists || !profile.readable) return { profile, ...(profile === undefined || !profile.exists ? {} : { profileError: new KubeError('E_PROFILE_UNREADABLE', 'the shell profile cannot be read') }) }
    try {
      const file = await readProfileFile(profile.target)
      const withSnapshot: KubeProfileInfo = { ...profile, snapshot: file.snapshot }
      const scan = scanBlocks(file.text)
      return { profile: withSnapshot, file, scan }
    } catch (error) {
      return {
        profile,
        ...(error instanceof KubeError ? { profileError: error } : { profileError: new KubeError('E_PROFILE_UNREADABLE', 'the shell profile cannot be read') }),
      }
    }
  }

  /** Resolve a cluster's merged file list without failing on missing paths. */
  private async resolveFiles(cluster: KubeClusterRecord): Promise<{ files: string[]; warnings: KubeActivationStatus['warnings'] }> {
    const merge = await mergeKubeconfigPaths(cluster.kubeconfigPaths, this.options.home)
    return { files: merge.files, warnings: merge.warnings }
  }

  /** Which shell the preview/export line should use. */
  private previewShell(profile: KubeProfileInfo | undefined): KubeShellKind {
    if (profile !== undefined) return profile.shell
    return this.options.platform === 'win32' ? 'powershell' : 'posix'
  }

  /** Build the activation status, optionally previewing one cluster's files. */
  async status(clusterId?: string): Promise<KubeActivationStatus> {
    const record = this.store.activation()
    const read = await this.readProfile()
    const profile = read.profile
    const supported = shellProfileSupported(profile, this.options.platform)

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
      } else if (record.effector === 'manual') {
        if (read.profileError !== undefined) {
          drift = 'profile-unreadable'
        } else if (read.scan !== undefined && (read.scan.malformed || read.scan.blocks.length > 0)) {
          drift = 'orphan-block'
        } else {
          effective = true
        }
      } else if (profile === undefined) {
        drift = 'profile-changed'
      } else if (!profile.exists) {
        drift = 'profile-missing'
      } else if (record.profilePath !== profile.target && record.profilePath !== profile.path) {
        drift = 'profile-changed'
      } else if (read.file === undefined || read.scan === undefined) {
        drift = 'profile-unreadable'
      } else if (read.scan.malformed) {
        drift = 'modified-block'
      } else if (read.scan.blocks.length > 1) {
        drift = 'multiple-blocks'
      } else if (read.scan.blocks.length === 0) {
        drift = 'missing-block'
      } else {
        const block = read.scan.blocks[0]!
        const expected = renderBlock({
          files: record.files,
          clusterId: record.clusterId,
          shell: record.shell ?? this.previewShell(profile),
          eol: detectEol(read.file.text),
        })
        if (block.clusterId !== record.clusterId || block.text !== expected) {
          drift = 'modified-block'
        } else {
          const resolved = await this.resolveFiles(cluster)
          if (!sameStrings(resolved.files, record.files)) drift = 'files-changed'
          else effective = true
        }
      }
    } else if (read.scan !== undefined && (read.scan.malformed || read.scan.blocks.length > 0)) {
      drift = 'orphan-block'
    }

    const shell = this.previewShell(profile)
    const exportValue = previewFiles !== undefined && previewFiles.length > 0 ? previewFiles.join(delimiter) : undefined
    let exportLine: string | undefined
    if (previewFiles !== undefined && previewFiles.length > 0) {
      try {
        exportLine = renderExportLine(previewFiles, shell)
      } catch {
        // A path that cannot be represented is reported through the preview
        // error, not by failing the whole status read.
        exportLine = undefined
      }
    }

    return {
      active: record !== undefined,
      effective,
      ...(record !== undefined ? { clusterId: record.clusterId } : {}),
      ...(record !== undefined && this.store.find(record.clusterId) !== undefined
        ? { clusterName: this.store.find(record.clusterId)!.name }
        : {}),
      ...(record !== undefined ? { effector: record.effector } : {}),
      supported,
      ...(profile !== undefined ? { profile } : {}),
      ...(previewFiles !== undefined ? { files: previewFiles } : {}),
      ...(exportValue !== undefined ? { exportValue } : {}),
      ...(exportLine !== undefined ? { exportLine } : {}),
      ...(drift !== undefined ? { drift } : {}),
      ...(read.file !== undefined && read.scan !== undefined
        ? (() => {
            const line = findExistingKubeconfigLine(read.file!.text, read.scan!.blocks)
            return line !== undefined ? { existingKubeconfigLine: line } : {}
          })()
        : {}),
      ...(warnings !== undefined && warnings.length > 0 ? { warnings } : {}),
      ...(previewError !== undefined ? { previewError: previewError.message } : {}),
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

  /** Activate one cluster, writing the managed block or recording a manual activation. */
  async activate(id: string, options: { effector?: KubeActivationEffector; snapshot?: KubeFileSnapshot } = {}): Promise<KubeActivationStatus> {
    const effector = options.effector ?? 'shell-profile'
    return await this.withLock(async () => {
      const cluster = this.store.find(id)
      if (cluster === undefined) throw new KubeError('E_CLUSTER_REMOVED', 'cluster ' + id + ' is not registered')
      const resolved = await this.resolveFiles(cluster)
      if (resolved.files.length === 0) {
        throw new KubeError('E_NO_KUBECONFIG', 'no kubeconfig file could be resolved for this cluster')
      }
      const current = this.store.activation()
      if (effector === 'manual') return await this.activateManual(cluster, resolved.files, current)
      return await this.activateShellProfile(cluster, resolved.files, current, options.snapshot)
    })
  }

  /** Record a manual activation; never touches the profile. */
  private async activateManual(cluster: KubeClusterRecord, files: string[], current: KubeActivationRecord | undefined): Promise<KubeActivationStatus> {
    if (current?.effector === 'shell-profile') {
      throw new KubeError('E_ACTIVE_PROFILE_CHANGED', 'another cluster is active in the terminal profile; deactivate it first')
    }
    const read = await this.readProfile()
    if (read.profileError !== undefined) throw read.profileError
    if (read.profile !== undefined && read.profile.exists) {
      if (read.scan !== undefined && (read.scan.malformed || read.scan.blocks.length > 0)) {
        throw new KubeError('E_ACTIVATION_DRIFT', 'the shell profile already holds a dsh-kube block; clean it up or deactivate first')
      }
    }
    const record: KubeActivationRecord = {
      clusterId: cluster.id,
      effector: 'manual',
      files: [...files],
      activatedAt: Date.now(),
    }
    this.store.setActivation(record)
    return await this.status(cluster.id)
  }

  /** Write/replace the managed block for a shell-profile activation. */
  private async activateShellProfile(
    cluster: KubeClusterRecord,
    files: string[],
    current: KubeActivationRecord | undefined,
    snapshot: KubeFileSnapshot | undefined,
  ): Promise<KubeActivationStatus> {
    const profile = await resolveProfile(this.profileOptions())
    if (profile === undefined || !shellProfileSupported(profile, this.options.platform)) {
      throw new KubeError('E_PROFILE_UNSUPPORTED', 'no writable shell profile is available; set shellProfilePath or use manual activation')
    }
    if (!profile.exists) throw new KubeError('E_PROFILE_NOT_FOUND', 'the shell profile does not exist; create it or set shellProfilePath')
    if (!profile.readable) throw new KubeError('E_PROFILE_UNREADABLE', 'the shell profile cannot be read; check its permissions')
    if (!profile.writable) throw new KubeError('E_PROFILE_WRITE_FAILED', 'the shell profile is read-only; check its permissions')
    if (current?.effector === 'shell-profile' && current.profilePath !== profile.target && current.profilePath !== profile.path) {
      throw new KubeError('E_ACTIVE_PROFILE_CHANGED', 'the current activation lives in another shell profile; deactivate it first')
    }
    const file = await readProfileFile(profile.target)
    if (!profileSnapshotMatches(snapshot, file.snapshot)) {
      throw new KubeError('E_STALE_FILE', 'the shell profile changed since it was read; refresh and retry')
    }
    const eol = detectEol(file.text)
    const block = renderBlock({ files, clusterId: cluster.id, shell: profile.shell, eol })
    const next = spliceBlock(file.text, block, eol)
    const record: KubeActivationRecord = {
      clusterId: cluster.id,
      effector: 'shell-profile',
      files: [...files],
      profilePath: profile.target,
      shell: profile.shell,
      activatedAt: Date.now(),
    }
    if (next === file.text) {
      const currentMatches = current !== undefined &&
        current.clusterId === cluster.id &&
        current.effector === 'shell-profile' &&
        current.profilePath === profile.target &&
        sameStrings(current.files, files)
      if (!currentMatches) this.store.setActivation(record)
      return await this.status(cluster.id)
    }
    await writeProfileAtomic({ target: profile.target, text: next, mode: file.mode, backupDir: this.options.profileBackups })
    try {
      this.store.setActivation(record)
    } catch (error) {
      try {
        await writeProfileAtomic({ target: profile.target, text: file.text, mode: file.mode, backupDir: this.options.profileBackups })
      } catch {
        // The profile backup still holds the original content.
      }
      throw new KubeError('E_ACTIVATION_FAILED', 'the shell profile was written but the activation could not be saved; the change was rolled back')
    }
    return await this.status(cluster.id)
  }

  /** Remove the activation; a manual record or a missing profile is a plain clear. */
  async deactivate(snapshot?: KubeFileSnapshot): Promise<KubeActivationStatus> {
    return await this.withLock(async () => {
      const current = this.store.activation()
      if (current === undefined) {
        const read = await this.readProfile()
        if (read.file !== undefined && read.scan !== undefined) {
          if (read.scan.malformed) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains a malformed dsh-kube block; fix it by hand first')
          if (read.scan.blocks.length > 1) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains more than one dsh-kube block; fix it by hand first')
          if (read.scan.blocks.length === 1) {
            if (!profileSnapshotMatches(snapshot, read.file.snapshot)) {
              throw new KubeError('E_STALE_FILE', 'the shell profile changed since it was read; refresh and retry')
            }
            const next = removeBlock(read.file.text)
            if (next !== read.file.text) {
              await writeProfileAtomic({ target: read.profile!.target, text: next, mode: read.file.mode, backupDir: this.options.profileBackups })
            }
          }
        }
        return await this.status()
      }
      if (current.effector === 'manual') {
        this.store.clearActivation()
        return await this.status()
      }
      const profilePath = current.profilePath
      if (profilePath === undefined) {
        this.store.clearActivation()
        return await this.status()
      }
      let file: ProfileFile
      try {
        file = await readProfileFile(profilePath)
      } catch (error) {
        if (error instanceof KubeError && error.code === 'E_PROFILE_NOT_FOUND') {
          this.store.clearActivation()
          return await this.status()
        }
        throw error
      }
      if (!profileSnapshotMatches(snapshot, file.snapshot)) {
        throw new KubeError('E_STALE_FILE', 'the shell profile changed since it was read; refresh and retry')
      }
      const scan = scanBlocks(file.text)
      if (scan.malformed) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains a malformed dsh-kube block; fix it by hand first')
      if (scan.blocks.length > 1) throw new KubeError('E_PROFILE_AMBIGUOUS', 'the shell profile contains more than one dsh-kube block; fix it by hand first')
      if (scan.blocks.length === 0) {
        this.store.clearActivation()
        return await this.status()
      }
      const next = removeBlock(file.text)
      try {
        await writeProfileAtomic({ target: profilePath, text: next, mode: file.mode, backupDir: this.options.profileBackups })
        this.store.clearActivation()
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
      return await this.status()
    })
  }
}
