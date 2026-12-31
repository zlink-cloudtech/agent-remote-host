/**
 * kubeconfig path expansion and the merged `KUBECONFIG` view.
 *
 * The plugin never copies, merges or rewrites a kubeconfig unless the user
 * explicitly applies a context switch. Reading builds the same environment
 * kubectl would see: expand `~`, expand directories into their kubeconfig
 * files in lexical order, deduplicate by real path while keeping the first
 * occurrence, and join the result with `path.delimiter`.
 *
 * A path that cannot be used becomes a {@link KubeWarning} instead of failing
 * the whole read, so one moved file does not hide the other registered files.
 *
 * @module @zlink-cloudtech/kube-core/kubeconfig
 */

import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { KubeFileSnapshot, KubeSnapshot, KubeWarning } from './protocol.ts'
import { expandHome } from '@zlink-cloudtech/remote-core'
import { KubeError } from './store.ts'

/** Extensions a directory scan accepts as kubeconfig files. */
export const KUBECONFIG_EXTENSIONS = ['.yaml', '.yml', '.conf', '.kubeconfig'] as const

/** Result of resolving the registered paths into the merged view. */
export interface KubeconfigMerge {
  /** Existing kubeconfig files, in merge order (the first one is the write target). */
  files: string[]
  /** Non-fatal problems met while resolving (missing path, empty directory, unreadable entry). */
  warnings: KubeWarning[]
}

/**
 * Expand a registered path: trim, expand a leading `~`.
 * @param raw - the path as the user typed it.
 * @param home - home directory used for `~` expansion (test seam).
 * @returns the expanded path (not necessarily existing).
 */
export function expandKubeconfigPath(raw: string, home: string = homedir()): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  return expandHome(trimmed, home)
}

/** Whether a file name carries a kubeconfig extension (case-insensitive). */
function hasKubeconfigExtension(name: string): boolean {
  const lower = name.toLowerCase()
  return KUBECONFIG_EXTENSIONS.some(extension => lower.endsWith(extension))
}

/** Plain lexical comparison, so the order is stable across platforms and locales. */
function compareNames(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** Describe one filesystem failure without leaking file content. */
function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
}

/**
 * Resolve registered paths into the merged kubeconfig file list.
 * @param paths - registered paths, in merge order.
 * @param home - home directory used for `~` expansion (test seam).
 * @returns existing files in merge order plus the non-fatal warnings.
 */
export async function mergeKubeconfigPaths(paths: readonly string[], home: string = homedir()): Promise<KubeconfigMerge> {
  const files: string[] = []
  const warnings: KubeWarning[] = []
  const seen = new Set<string>()
  for (const raw of paths) {
    const expanded = expandKubeconfigPath(raw, home)
    if (expanded === '') continue
    let stats
    try {
      stats = await stat(expanded)
    } catch (error) {
      const code = errorCode(error)
      if (code === 'ENOENT') {
        warnings.push({ code: 'missing-path', message: `kubeconfig path does not exist: ${expanded}`, path: expanded })
      } else {
        warnings.push({ code: 'unreadable', message: `kubeconfig path cannot be read: ${expanded}`, path: expanded })
      }
      continue
    }
    if (stats.isDirectory()) {
      let names: string[]
      try {
        names = await readdir(expanded)
      } catch {
        warnings.push({ code: 'unreadable', message: `kubeconfig directory cannot be read: ${expanded}`, path: expanded })
        continue
      }
      const matches = names.filter(hasKubeconfigExtension).sort(compareNames)
      if (matches.length === 0) {
        warnings.push({ code: 'empty-dir', message: `kubeconfig directory holds no kubeconfig file: ${expanded}`, path: expanded })
        continue
      }
      for (const name of matches) {
        await include(join(expanded, name), expanded)
      }
      continue
    }
    if (!stats.isFile()) {
      warnings.push({ code: 'unreadable', message: `kubeconfig path is not a regular file: ${expanded}`, path: expanded })
      continue
    }
    await include(expanded, expanded)
  }
  return { files, warnings }

  /** Add one candidate file, deduplicated by real path and keeping merge order. */
  async function include(candidate: string, warningPath: string): Promise<void> {
    let key = candidate
    try {
      key = await realpath(candidate)
    } catch {
      // A dangling symlink still has a stable path of its own.
    }
    if (seen.has(key)) return
    try {
      const stats = await stat(candidate)
      if (!stats.isFile()) {
        warnings.push({ code: 'unreadable', message: `kubeconfig path is not a regular file: ${candidate}`, path: warningPath })
        return
      }
    } catch {
      warnings.push({ code: 'unreadable', message: `kubeconfig file cannot be read: ${candidate}`, path: warningPath })
      return
    }
    seen.add(key)
    files.push(candidate)
  }
}

/**
 * Build the `KUBECONFIG` environment kubectl must run with.
 * @param files - merged kubeconfig files, in merge order.
 * @returns an environment fragment to merge over `process.env`.
 */
export function buildKubeconfigEnv(files: readonly string[]): Record<string, string> {
  return { KUBECONFIG: files.join(delimiter) }
}

/** The file a switch writes: the first existing file of the merged list. */
export function writeTargetOf(files: readonly string[]): string | undefined {
  return files[0]
}

/**
 * Snapshot the identity of every merged kubeconfig file (the optimistic lock).
 * @param files - merged kubeconfig files, in merge order.
 * @returns one snapshot entry per file, in the same order.
 * @throws KubeError E_KUBECONFIG_UNREADABLE when a file disappeared or became unreadable.
 */
export async function snapshotFiles(files: readonly string[]): Promise<KubeFileSnapshot[]> {
  const snapshots: KubeFileSnapshot[] = []
  for (const path of files) {
    let content: Buffer
    let stats
    try {
      content = await readFile(path)
      stats = await stat(path)
    } catch {
      throw new KubeError('E_KUBECONFIG_UNREADABLE', 'a registered kubeconfig file can no longer be read; refresh the cluster')
    }
    snapshots.push({
      path,
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      sha256: createHash('sha256').update(content).digest('hex'),
    })
  }
  return snapshots
}

/**
 * Compare a read snapshot with the current file state (lost-update guard).
 * @param expected - the snapshot the client echoed back.
 * @param actual - the snapshot taken right before writing.
 * @returns true when every file and the write target are unchanged.
 */
export function snapshotsMatch(expected: KubeSnapshot | undefined, actual: KubeSnapshot): boolean {
  if (expected === undefined) return false
  if (expected.writeTarget !== actual.writeTarget) return false
  if (expected.files.length !== actual.files.length) return false
  for (let index = 0; index < expected.files.length; index += 1) {
    const want = expected.files[index]!
    const have = actual.files[index]!
    if (want.path !== have.path) return false
    if (want.sha256 !== have.sha256) return false
    if (want.size !== have.size) return false
    if (want.mtimeMs !== have.mtimeMs) return false
  }
  return true
}