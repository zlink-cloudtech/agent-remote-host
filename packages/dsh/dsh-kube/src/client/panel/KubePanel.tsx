/**
 * The K8s page: a cluster column and the context detail of the selected one.
 *
 * Everything here is kubeconfig-level. The page reads the merged view through
 * the Host (never the filesystem directly), lets the user select a context row
 * and confirms one write: `current-context`. It never contacts a cluster, so
 * the only failures it can surface are file- and kubectl-shaped ones.
 *
 * The selected cluster, the rows and the backup list live in the controller:
 * the shell mounts this page only while its tab is active, so component state
 * would drop them on every tab switch and re-read kubeconfig each time.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentType, ReactElement } from 'react'
import type { KubeActivationStatus, KubeBackupInfo, KubeClusterSummary, KubeContextRow, KubeContextsResult, KubeFileSnapshot, KubeHookStatus } from '../../protocol.ts'
import { KubeApi, KubeApiError } from '../api.ts'
import { errorMessage, tt } from '../locales.ts'
import { ActivationDialog, driftText } from './ActivationDialog.tsx'
import { ApplyDialog } from './ApplyDialog.tsx'
import { ClusterDialog } from './ClusterDialog.tsx'
import { HookDialog } from './HookDialog.tsx'
import type { KubePanelController } from './controller.ts'
import css from './panel.module.css'

/** The panel page props. */
export interface KubePanelProps {
  /** The panel state owner (clusters, read data, selection, backups). */
  controller: KubePanelController
  /** The API client every read and write goes through. */
  api: KubeApi
}

/** Which dialog is open, if any. */
type PanelDialog =
  | { kind: 'cluster'; editing?: KubeClusterSummary }
  | { kind: 'apply'; target: KubeContextRow }
  | { kind: 'restore'; backup: KubeBackupInfo }
  | { kind: 'activate' }
  | { kind: 'hook'; mode: 'install' | 'uninstall' }

/** The status dot a cluster row shows. */
type ClusterDot = 'ok' | 'error' | 'inactive' | 'unknown'

/**
 * Whether the cluster is the active one, using the verified activation status
 * when it has loaded and the list projection as the fallback.
 * @param cluster - the cluster summary.
 * @param activation - the last activation status, when loaded.
 * @returns true when this cluster is the active one.
 */
function clusterIsActive(cluster: KubeClusterSummary, activation: KubeActivationStatus | undefined): boolean {
  return activation === undefined
    ? cluster.active
    : activation.active && activation.clusterId === cluster.id
}

/**
 * The dot kind of one cluster: activation state, not kubeconfig read health.
 * Green means active and effective, red means active with drift, gray means
 * inactive, and unknown is only used before the activation status loads.
 * @param cluster - the cluster summary.
 * @param activation - the last activation status, when loaded.
 * @returns the dot state.
 */
function dotOf(cluster: KubeClusterSummary, activation: KubeActivationStatus | undefined): ClusterDot {
  if (activation === undefined) return 'unknown'
  if (!clusterIsActive(cluster, activation)) return 'inactive'
  return activation.effective ? 'ok' : 'error'
}

/**
 * The tooltip of one cluster's activation dot.
 * @param cluster - the cluster summary.
 * @param activation - the last activation status, when loaded.
 * @returns a human-readable activation state.
 */
function dotTitleOf(cluster: KubeClusterSummary, activation: KubeActivationStatus | undefined): string {
  if (activation === undefined) return tt('activation.bar.reading')
  if (!clusterIsActive(cluster, activation)) return tt('activation.inactive')
  if (activation.effective) return tt('activation.badge.active')
  return tt('activation.bar.drift', { reason: driftText(activation.drift) })
}

/** One kubeconfig file row in the detail file list. */
interface KubeFileRow {
  /** Resolved file or the registered path that could not be resolved. */
  path: string
  /** File health (not the activation state). */
  status: 'ok' | 'missing' | 'unreadable' | 'empty-dir'
  /** Whether a switch writes this file. */
  effective: boolean
}

/** Build the detail file list from a successful merged-view read. */
function fileRowsOf(data: KubeContextsResult | undefined): KubeFileRow[] {
  if (data === undefined) return []
  const rows: KubeFileRow[] = []
  const seen = new Set<string>()
  for (const file of data.snapshot.files) {
    rows.push({ path: file.path, status: 'ok', effective: file.path === data.writeTarget })
    seen.add(file.path)
  }
  for (const warning of data.warnings) {
    if (warning.path === undefined || seen.has(warning.path)) continue
    const status = warning.code === 'missing-path'
      ? 'missing'
      : warning.code === 'empty-dir' ? 'empty-dir' : 'unreadable'
    rows.push({ path: warning.path, status, effective: warning.path === data.writeTarget })
    seen.add(warning.path)
  }
  return rows
}

/** Localized file-health label. */
function fileStatusText(status: KubeFileRow['status']): string {
  if (status === 'missing') return tt('files.missing')
  if (status === 'unreadable') return tt('files.unreadable')
  if (status === 'empty-dir') return tt('files.emptyDir')
  return tt('files.ok')
}

/**
 * Error text of a thrown value, preferring the stable wire code's own copy
 * only when the route sent no readable message.
 * @param cause - whatever the API client threw.
 * @returns the message and the wire code, when any.
 */
function describeFailure(cause: unknown): { message: string; code?: KubeApiError['code'] } {
  if (cause instanceof KubeApiError) return { message: cause.message, code: cause.code }
  return { message: errorMessage(cause) }
}

/** Localized text of the one-time terminal hook state. */
function hookStateText(hook: KubeHookStatus): string {
  const path = hook.path ?? ''
  switch (hook.state) {
    case 'installed': return tt('hook.state.installed', { path })
    case 'missing': return tt('hook.state.missing', { path })
    case 'outdated': return tt('hook.state.outdated', { path })
    case 'ambiguous': return tt('hook.state.ambiguous', { path })
    default: return tt('hook.state.unsupported')
  }
}

/** The two-column Kubernetes context page. */
export function KubePanel({ controller, api }: KubePanelProps) {
  const snapshot = useSyncExternalStore(
    useCallback(listener => controller.subscribe(listener), [controller]),
    useCallback(() => controller.getSnapshot(), [controller]),
  )
  const [dialog, setDialog] = useState<PanelDialog | undefined>(undefined)
  const [notice, setNotice] = useState<string | undefined>(undefined)
  /** Read sequence: a response for a cluster the user already left is dropped. */
  const seqRef = useRef(0)
  /** Activation-status sequence, independent from the context read. */
  const activationSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const failure = useCallback((cause: unknown): void => {
    controller.loadError(describeFailure(cause))
  }, [controller])

  /** Read the merged view and the backups of one cluster. */
  const loadContexts = useCallback(async (id: string): Promise<void> => {
    const seq = seqRef.current + 1
    seqRef.current = seq
    controller.beginLoad()
    try {
      const data = await api.readContexts(id)
      const backups = await api.listBackups(id)
      if (!mountedRef.current || seq !== seqRef.current) return
      controller.loadSuccess(data)
      controller.setBackups(backups)
    } catch (cause) {
      if (!mountedRef.current || seq !== seqRef.current) return
      failure(cause)
    }
  }, [api, controller, failure])

  /** Read the terminal activation status, previewing the selected cluster. */
  const loadActivation = useCallback(async (id?: string): Promise<void> => {
    const seq = activationSeqRef.current + 1
    activationSeqRef.current = seq
    try {
      const status = await api.activationStatus(id)
      if (!mountedRef.current || seq !== activationSeqRef.current) return
      controller.setActivation(status)
    } catch (cause) {
      if (!mountedRef.current || seq !== activationSeqRef.current) return
      controller.setActivationError(describeFailure(cause))
    }
  }, [api, controller])

  /**
   * Re-read the cluster list and keep (or pick) the selected cluster.
   * @param selectId - a cluster to select after the refresh (a fresh save).
   */
  const loadClusters = useCallback(async (selectId?: string): Promise<void> => {
    try {
      const clusters = await api.listClusters()
      if (!mountedRef.current) return
      controller.setClusters(clusters)
      const current = controller.getSnapshot().clusterId
      const wanted = selectId !== undefined && clusters.some(cluster => cluster.id === selectId)
        ? selectId
        : (current !== undefined && clusters.some(cluster => cluster.id === current) ? current : clusters[0]?.id)
      if (wanted !== undefined) controller.selectCluster(wanted)
    } catch (cause) {
      if (!mountedRef.current) return
      failure(cause)
    }
  }, [api, controller, failure])

  useEffect(() => {
    void loadClusters()
  }, [loadClusters])

  const clusterId = snapshot.clusterId
  useEffect(() => {
    if (clusterId === undefined) return
    void loadContexts(clusterId)
  }, [clusterId, loadContexts])

  useEffect(() => {
    if (clusterId === undefined) return
    void loadActivation(clusterId)
  }, [clusterId, loadActivation])

  const selectedCluster = snapshot.clusters.find(cluster => cluster.id === clusterId)
  const data = snapshot.data
  const rows = data?.contexts ?? []
  const fileRows = fileRowsOf(data)
  const current = data?.current
  const writeTarget = data?.writeTarget ?? selectedCluster?.writeTarget
  const latestBackup = snapshot.backups[0]
  const activation = snapshot.activation
  const activationError = snapshot.activationError
  const selectedRecordActive = selectedCluster?.active === true
  const selectedEffective = activation !== undefined
    && activation.active
    && activation.effective
    && activation.clusterId === clusterId
  const canApply = data !== undefined && snapshot.selectedContext !== undefined
    && snapshot.selectedContext !== current && selectedEffective && !snapshot.busy && !snapshot.loading
  const canRestore = data !== undefined && latestBackup !== undefined && selectedEffective && !snapshot.busy && !snapshot.loading

  /** Whether a cluster is the record-active and verifiably effective one. */
  const clusterState = (cluster: KubeClusterSummary): { active: boolean; effective: boolean } => {
    const active = clusterIsActive(cluster, activation)
    const effective = active && (activation === undefined ? true : activation.effective)
    return { active, effective }
  }

  const removeCluster = async (): Promise<void> => {
    const cluster = selectedCluster
    if (cluster === undefined) return
    if (!window.confirm(tt('detail.deleteConfirm', { name: cluster.name }))) return
    controller.setBusy(true)
    try {
      await api.deleteCluster(cluster.id)
      await loadClusters()
    } catch (cause) {
      if (mountedRef.current) failure(cause)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /** Remove the terminal activation and refresh every projection. */
  const deactivate = async (): Promise<void> => {
    const fresh = controller.getSnapshot()
    const status = fresh.activation
    const id = fresh.clusterId
    if (!window.confirm(tt('activation.deactivateConfirm'))) return
    controller.setBusy(true)
    try {
      await api.deactivate(status?.legacy?.snapshot !== undefined ? { profile: status.legacy.snapshot } : {})
      if (mountedRef.current) setNotice(tt('activation.deactivated'))
      await loadClusters()
      if (id !== undefined) {
        await loadActivation(id)
        await loadContexts(id)
      }
    } catch (cause) {
      if (mountedRef.current) failure(cause)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /** Activate the selected cluster; the dialog turns failures into inline copy. */
  const submitActivate = async (): Promise<void> => {
    const fresh = controller.getSnapshot()
    const cluster = fresh.clusters.find(candidate => candidate.id === fresh.clusterId)
    if (cluster === undefined) throw new Error(tt('detail.loading'))
    controller.setBusy(true)
    try {
      await api.activate({ id: cluster.id })
      if (mountedRef.current) setNotice(tt('activation.success'))
      await loadClusters()
      await loadActivation(cluster.id)
      await loadContexts(cluster.id)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /** Install/update or remove the one-time shell hook; errors bubble to the dialog. */
  const submitHook = async (
    mode: 'install' | 'uninstall',
    snapshot: KubeFileSnapshot | undefined,
    legacySnapshot: KubeFileSnapshot | undefined,
  ): Promise<void> => {
    const id = controller.getSnapshot().clusterId
    controller.setBusy(true)
    try {
      if (mode === 'install') {
        await api.installHook({
          ...(snapshot !== undefined ? { profile: snapshot } : {}),
          ...(legacySnapshot !== undefined ? { legacy: legacySnapshot } : {}),
        })
        if (mountedRef.current) setNotice(tt('hook.installed'))
      } else {
        await api.uninstallHook(snapshot !== undefined ? { profile: snapshot } : {})
        if (mountedRef.current) setNotice(tt('hook.uninstalled'))
      }
      if (id !== undefined) await loadActivation(id)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /**
   * Switch the active context. The snapshot is read at call time so a retry
   * right after a stale-file refresh submits the fresh lock.
   * @param context - the target context name.
   */
  const submitApply = async (context: string): Promise<void> => {
    const fresh = controller.getSnapshot().data
    if (fresh === undefined) throw new Error(tt('detail.loading'))
    controller.setBusy(true)
    try {
      const result = await api.useContext({ id: fresh.cluster.id, context, snapshot: fresh.snapshot })
      if (mountedRef.current) setNotice(tt('apply.success', { context: result.current }))
      await loadContexts(fresh.cluster.id)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /** Restore the newest backup of the selected cluster. */
  const submitRestore = async (): Promise<void> => {
    const fresh = controller.getSnapshot()
    const target = fresh.data
    const backup = fresh.backups[0]
    if (target === undefined || backup === undefined) throw new Error(tt('detail.loading'))
    controller.setBusy(true)
    try {
      const result = await api.restore({ id: target.cluster.id, backupId: backup.id, snapshot: target.snapshot })
      if (mountedRef.current) setNotice(tt('apply.restoreSuccess', { context: result.current ?? tt('apply.none') }))
      await loadContexts(target.cluster.id)
    } finally {
      if (mountedRef.current) controller.setBusy(false)
    }
  }

  /** The file changed under us: say so and re-read instead of retrying blind. */
  const handleStale = (): void => {
    setNotice(tt('apply.staleFile'))
    const id = controller.getSnapshot().clusterId
    if (id !== undefined) {
      void loadContexts(id)
      void loadActivation(id)
    }
  }

  /** The shell profile changed under us: refresh the activation status. */
  const handleActivationStale = (): void => {
    setNotice(tt('activation.staleFile'))
    const id = controller.getSnapshot().clusterId
    if (id !== undefined) void loadActivation(id)
  }

  const openCreate = (): void => {
    setNotice(undefined)
    setDialog({ kind: 'cluster' })
  }

  const openEdit = (): void => {
    if (selectedCluster === undefined) return
    setDialog({ kind: 'cluster', editing: selectedCluster })
  }

  const openApply = (): void => {
    const target = rows.find(row => row.name === snapshot.selectedContext)
    if (target === undefined) return
    setDialog({ kind: 'apply', target })
  }

  const openRestore = (): void => {
    if (latestBackup === undefined) return
    setDialog({ kind: 'restore', backup: latestBackup })
  }

  const openActivate = (): void => {
    if (activation === undefined) return
    setNotice(undefined)
    setDialog({ kind: 'activate' })
  }

  const activationBar = ((): { kind: 'ok' | 'error' | undefined; text: string } => {
    if (activationError !== undefined) return { kind: 'error', text: activationError.message }
    if (activation === undefined) return { kind: undefined, text: tt('activation.bar.reading') }
    if (activation.active) {
      if (activation.effective) {
        return {
          kind: 'ok',
          text: tt('activation.bar.active', {
            cluster: activation.clusterName ?? activation.clusterId ?? '',
          }),
        }
      }
      return { kind: 'error', text: tt('activation.bar.drift', { reason: driftText(activation.drift) }) }
    }
    return { kind: undefined, text: tt('activation.bar.inactive') }
  })()

  return (
    <div className={css.panel} data-dsh-plugin="kube">
      <aside className={css.sidebar} data-dsh-part="cluster-list">
        <div className={css.sidebarHead}>
          <h3 className={css.sidebarTitle}>{tt('panel.title')}</h3>
          <button type="button" className={css.ghostButton} onClick={openCreate}>
            <span aria-hidden="true">+</span> {tt('clusters.add')}
          </button>
        </div>
        {snapshot.clusters.length === 0
          ? <p className={css.hint}>{tt('clusters.empty')}</p>
          : (
            <div className={css.clusterList}>
              {snapshot.clusters.map(cluster => {
                const state = clusterState(cluster)
                return (
                  <button
                    key={cluster.id}
                    type="button"
                    className={css.clusterItem}
                    data-cluster={cluster.id}
                    data-active={cluster.id === clusterId ? '' : undefined}
                    data-activation={state.active ? (state.effective ? 'effective' : 'drift') : 'inactive'}
                    aria-pressed={cluster.id === clusterId}
                    title={dotTitleOf(cluster, activation)}
                    onClick={() => { setNotice(undefined); controller.selectCluster(cluster.id) }}
                  >
                    <span className={css.statusDot} data-status={dotOf(cluster, activation)} aria-hidden="true" />
                    <span className={css.clusterName}>{cluster.name}</span>
                    <span className={css.clusterContext}>
                      {state.effective
                        ? (cluster.currentContext ?? tt('clusters.noCurrent'))
                        : state.active ? tt('activation.driftShort') : tt('activation.inactive')}
                    </span>
                    <span className={css.clusterMeta}>
                      {cluster.contextCount === undefined
                        ? tt('clusters.status.unknown')
                        : tt('clusters.contextCount', { count: cluster.contextCount })}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
      </aside>
      <section className={css.content} aria-busy={snapshot.loading}>
        {snapshot.clusters.length > 0 && (
          <div
            className={css.banner + ' ' + css.activationBar}
            data-kind={activationBar.kind}
            data-dsh-part="activation"
            role={activationBar.kind === 'error' ? 'alert' : 'status'}
          >
            <span className={css.activationText}>{activationBar.text}</span>
            {activation?.active && (
              <button type="button" className={css.ghostButton} disabled={snapshot.busy} onClick={() => { void deactivate() }}>
                {tt('activation.deactivate')}
              </button>
            )}
          </div>
        )}
        {snapshot.clusters.length > 0 && activation !== undefined && (
          <div className={css.banner} data-dsh-part="hook" data-hook-state={activation.hook.state}>
            <span className={css.activationText}>{hookStateText(activation.hook)}</span>
            {(activation.hook.state === 'installed' || activation.hook.state === 'outdated') && (
              <button
                type="button"
                className={css.ghostButton}
                disabled={snapshot.busy}
                onClick={() => { setDialog({ kind: 'hook', mode: 'uninstall' }) }}
              >
                {tt('hook.uninstall')}
              </button>
            )}
            {(activation.hook.state === 'missing' || activation.hook.state === 'outdated') && (
              <button
                type="button"
                className={css.ghostButton}
                disabled={snapshot.busy || activation.hook.writable === false}
                onClick={() => { setDialog({ kind: 'hook', mode: 'install' }) }}
              >
                {tt('hook.install')}
              </button>
            )}
            {activation.legacy !== undefined && (
              <>
                <span className={css.hint}>{tt('legacy.hint', { path: activation.legacy.path })}</span>
                <button
                  type="button"
                  className={css.ghostButton}
                  disabled={snapshot.busy || activation.hook.state === 'unsupported' || activation.hook.state === 'ambiguous' || activation.hook.writable === false}
                  onClick={() => { setDialog({ kind: 'hook', mode: 'install' }) }}
                >
                  {tt('legacy.migrate')}
                </button>
              </>
            )}
          </div>
        )}
        {snapshot.clusters.length === 0
          ? (
            <div className={css.empty} data-dsh-part="empty-state">
              <p className={css.emptyTitle}>{tt('clusters.empty')}</p>
              <p className={css.hint}>{tt('clusters.emptyHint')}</p>
              <button type="button" className={css.primaryButton} onClick={openCreate}>{tt('clusters.add')}</button>
            </div>
          )
          : selectedCluster === undefined
            ? <div className={css.empty}><p className={css.hint}>{tt('clusters.selectHint')}</p></div>
            : (
              <>
                <header className={css.header}>
                  <div className={css.headerMain}>
                    <h2 className={css.headerTitle}>{selectedCluster.name}</h2>
                    <div className={css.headerMeta}>
                      <span>{tt('detail.writeTarget')}</span>
                      <span className={css.writeTarget} title={writeTarget}>{writeTarget ?? '—'}</span>
                    </div>
                    <div className={css.headerMeta}>
                      <span>{tt('detail.currentLabel')}</span>
                      {selectedEffective && current !== undefined
                        ? <span className={css.badge} data-kind="current" data-current-context={current}>{current}</span>
                        : (
                          <span className={css.badge} data-kind="muted">
                            {selectedEffective
                              ? tt('detail.noCurrent')
                              : selectedRecordActive ? tt('activation.driftShort') : tt('activation.inactive')}
                          </span>
                        )}
                    </div>
                  </div>
                  <div className={css.actions}>
                    {selectedEffective
                      ? (
                        <button type="button" className={css.ghostButton} disabled={snapshot.busy} onClick={() => { void deactivate() }}>
                          {tt('activation.deactivate')}
                        </button>
                      )
                      : (
                        <button
                          type="button"
                          className={css.ghostButton}
                          data-activation="activate"
                          disabled={snapshot.busy || activation === undefined}
                          onClick={openActivate}
                        >
                          {selectedRecordActive ? tt('activation.reactivate') : tt('activation.activate')}
                        </button>
                      )}
                    <button
                      type="button"
                      className={css.ghostButton}
                      disabled={snapshot.loading}
                      onClick={() => { void loadContexts(selectedCluster.id); void loadActivation(selectedCluster.id) }}
                    >
                      {tt('detail.refresh')}
                    </button>
                    <button type="button" className={css.linkButton} onClick={openEdit}>{tt('detail.edit')}</button>
                    <button type="button" className={css.linkButton} data-danger="" disabled={snapshot.busy || selectedRecordActive} onClick={() => { void removeCluster() }}>
                      {tt('detail.delete')}
                    </button>
                  </div>
                </header>
                {notice !== undefined && <div className={css.banner} data-kind="ok" role="status">{notice}</div>}
                {snapshot.error !== undefined && (
                  <div className={css.banner} data-kind="error" role="alert">
                    {snapshot.error.message}
                    {snapshot.error.code === 'E_KUBECTL_NOT_FOUND' && <p className={css.bannerHint}>{tt('status.kubectlMissing')}</p>}
                  </div>
                )}
                {data !== undefined && data.warnings.length > 0 && (
                  <div className={css.banner}>
                    {tt('detail.warnings', { count: data.warnings.length, first: data.warnings[0]?.message ?? '' })}
                  </div>
                )}
                {data !== undefined && fileRows.length > 0 && (
                  <section className={css.fileList} data-dsh-part="kubeconfig-files">
                    <div className={css.fileListHead}>
                      <span className={css.fileListTitle}>{tt('files.title')}</span>
                      <span className={css.hint}>{tt('files.count', { count: fileRows.length })}</span>
                    </div>
                    <div className={css.fileTableWrap}>
                      <table className={css.table + ' ' + css.fileTable}>
                        <thead>
                          <tr>
                            <th>{tt('files.path')}</th>
                            <th>{tt('files.status')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {fileRows.map(row => (
                            <tr key={row.path} data-file={row.path} data-file-status={row.status}>
                              <td>
                                <span className={css.filePath}>
                                  <span className={css.mono}>{row.path}</span>
                                  {row.effective && (
                                    <span className={css.badge} data-kind="current">{tt('files.writeTarget')}</span>
                                  )}
                                </span>
                              </td>
                              <td>
                                <span
                                  className={css.badge}
                                  data-kind={row.status === 'ok' ? 'ok' : row.status === 'empty-dir' ? 'muted' : 'error'}
                                >
                                  {fileStatusText(row.status)}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
                {snapshot.loading && data === undefined
                  ? <div className={css.loading}>{tt('detail.loading')}</div>
                  : (
                    <div className={css.tableWrap}>
                      <table className={css.table}>
                        <thead>
                          <tr>
                            <th className={css.radioCell} aria-label={tt('table.selectHint')} />
                            <th>{tt('table.name')}</th>
                            <th>{tt('table.cluster')}</th>
                            <th>{tt('table.user')}</th>
                            <th>{tt('table.namespace')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map(row => {
                            const selected = row.name === snapshot.selectedContext
                            const isCurrent = selectedEffective && row.name === current
                            return (
                              <tr
                                key={row.name}
                                data-context={row.name}
                                data-selected={selected ? '' : undefined}
                                aria-selected={selected}
                                onClick={() => { controller.setSelectedContext(row.name) }}
                              >
                                <td className={css.radioCell}>
                                  <input
                                    type="radio"
                                    name="dsh-kube-context"
                                    aria-label={row.name}
                                    checked={selected}
                                    onChange={() => { controller.setSelectedContext(row.name) }}
                                  />
                                </td>
                                <td>
                                  <span className={css.nameCell}>
                                    <span className={`${css.nameText} ${css.mono}`}>{row.name}</span>
                                    {isCurrent && <span className={css.badge} data-kind="current">{tt('table.current')}</span>}
                                  </span>
                                </td>
                                <td className={css.cellMuted}>{row.cluster}</td>
                                <td className={css.cellMuted}>{row.user}</td>
                                <td className={css.cellMuted}>{row.namespace ?? '—'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                      {rows.length === 0 && <div className={css.emptyCell}>{tt('detail.empty')}</div>}
                    </div>
                  )}
                <footer className={css.footer}>
                  <button type="button" className={css.primaryButton} disabled={!canApply} onClick={openApply}>
                    {tt('actions.apply')}
                  </button>
                  <button type="button" className={css.ghostButton} disabled={!canRestore} onClick={openRestore}>
                    {tt('actions.restore')}
                  </button>
                  {!selectedEffective
                    ? <span className={css.hint}>{tt('activation.applyHint')}</span>
                    : (rows.length > 0 && <span className={css.hint}>{tt('table.selectHint')}</span>)}
                </footer>
              </>
            )}
      </section>
      {dialog?.kind === 'cluster' && (
        <ClusterDialog
          api={api}
          editing={dialog.editing}
          onClose={() => { setDialog(undefined) }}
          onSaved={cluster => {
            setDialog(undefined)
            setNotice(undefined)
            void loadClusters(cluster.id)
            void loadActivation(cluster.id)
          }}
        />
      )}
      {dialog?.kind === 'apply' && data !== undefined && (
        <ApplyDialog
          mode="apply"
          current={current}
          target={dialog.target}
          writeTarget={data.writeTarget}
          busy={snapshot.busy}
          onSubmit={() => submitApply(dialog.target.name)}
          onStale={handleStale}
          onClose={() => { setDialog(undefined) }}
        />
      )}
      {dialog?.kind === 'restore' && data !== undefined && (
        <ApplyDialog
          mode="restore"
          current={current}
          restoreTo={dialog.backup.currentContext}
          writeTarget={data.writeTarget}
          backupAt={dialog.backup.at}
          busy={snapshot.busy}
          onSubmit={submitRestore}
          onStale={handleStale}
          onClose={() => { setDialog(undefined) }}
        />
      )}
      {dialog?.kind === 'activate' && selectedCluster !== undefined && activation !== undefined && (
        <ActivationDialog
          cluster={selectedCluster}
          status={activation}
          busy={snapshot.busy}
          onActivate={submitActivate}
          onStale={handleActivationStale}
          onClose={() => { setDialog(undefined) }}
        />
      )}
      {dialog?.kind === 'hook' && activation !== undefined && (
        <HookDialog
          mode={dialog.mode}
          status={activation}
          busy={snapshot.busy}
          onInstall={(snapshot, legacy) => submitHook('install', snapshot, legacy)}
          onUninstall={snapshot => submitHook('uninstall', snapshot, undefined)}
          onStale={handleActivationStale}
          onClose={() => { setDialog(undefined) }}
        />
      )}
    </div>
  )
}

/**
 * The sidebar glyph the shell asks for at its own size and active state. The
 * shell owns the row, label and rail geometry; this component draws only the
 * glyph, like every other panel row.
 * @param props - the shell's icon share: square edge and selection state.
 * @returns the decorative context-switch glyph.
 */
export function KubePanelIcon({ size }: { size: number; active: boolean }): ReactElement {
  return (
    <svg
      data-dsh-panel-entry="kube"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 1.9 13.6 5v6L8 14.1 2.4 11V5z" />
      <path d="M8 5.4 10.4 8 8 10.6 5.6 8z" />
    </svg>
  )
}

/**
 * The page the remote shell (or this package's own fallback entry) mounts.
 * Both registration paths use this factory, so the contributed page and the
 * stand-alone page are the same component.
 * @param controller - the panel state owner.
 * @param api - the API client the page operates through.
 * @returns a zero-prop component the slot registry can render.
 */
export function createKubePanelPage(controller: KubePanelController, api: KubeApi): ComponentType {
  return function KubePanelPage() {
    return (
      <div className={css.view} data-dsh-kube-view="" data-dsh-plugin="kube">
        <KubePanel controller={controller} api={api} />
      </div>
    )
  }
}
