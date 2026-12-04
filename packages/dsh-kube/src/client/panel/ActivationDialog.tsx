/**
 * Activation confirmation: shows the exact files that will be exported, the
 * shell profile that will receive the managed block, and the two effectors.
 *
 * The profile write is a visible, reversible side effect, so the dialog
 * restates it before the click: the block goes at EOF, overrides an earlier
 * KUBECONFIG, and is backed up. Manual activation is the escape hatch for
 * platforms without an auto-writable profile (and for users who manage
 * KUBECONFIG themselves).
 */
import { useEffect, useState } from 'react'
import type {
  KubeActivationDrift,
  KubeActivationEffector,
  KubeActivationStatus,
  KubeClusterSummary,
} from '../../protocol.ts'
import { KubeApiError } from '../api.ts'
import { errorMessage, tt, type KubeKey } from '../locales.ts'
import css from './panel.module.css'

/** Localized copy for each drift reason. */
const DRIFT_KEYS: Record<KubeActivationDrift, KubeKey> = {
  'missing-block': 'activation.drift.missing-block',
  'modified-block': 'activation.drift.modified-block',
  'multiple-blocks': 'activation.drift.multiple-blocks',
  'orphan-block': 'activation.drift.orphan-block',
  'files-changed': 'activation.drift.files-changed',
  'cluster-missing': 'activation.drift.cluster-missing',
  'profile-changed': 'activation.drift.profile-changed',
  'profile-missing': 'activation.drift.profile-missing',
  'profile-unreadable': 'activation.drift.profile-unreadable',
}

/** Human-readable drift reason. */
export function driftText(drift: KubeActivationDrift | undefined): string {
  return drift === undefined ? tt('activation.driftShort') : tt(DRIFT_KEYS[drift])
}

/** Activation dialog props. */
export interface ActivationDialogProps {
  /** The cluster being activated. */
  cluster: KubeClusterSummary
  /** The activation status read for this cluster. */
  status: KubeActivationStatus
  /** Whether another panel action is in flight. */
  busy: boolean
  /** Activate with the chosen effector; rejected errors are shown inline. */
  onActivate: (effector: KubeActivationEffector) => Promise<void>
  /** The profile changed outside the panel: refresh the status and retry. */
  onStale: () => void
  /** Close without activating. */
  onClose: () => void
}

/** The activation confirmation modal. */
export function ActivationDialog({ cluster, status, busy, onActivate, onStale, onClose }: ActivationDialogProps) {
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [onClose])

  const submit = async (effector: KubeActivationEffector): Promise<void> => {
    setError(null)
    setStale(false)
    setPending(true)
    try {
      await onActivate(effector)
      onClose()
    } catch (cause) {
      if (cause instanceof KubeApiError && cause.code === 'E_STALE_FILE') {
        setStale(true)
        onStale()
      } else {
        setError(errorMessage(cause))
      }
    } finally {
      setPending(false)
    }
  }

  const profile = status.profile
  const profileReady = status.supported &&
    profile !== undefined &&
    profile.exists &&
    profile.readable &&
    profile.writable
  const disabled = busy || pending
  const files = status.files ?? []
  const otherActive = status.active && status.clusterId !== cluster.id

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" aria-label={tt('activation.title', { name: cluster.name })} onClick={event => { event.stopPropagation() }}>
        <h3 className={css.modalTitle}>{tt('activation.title', { name: cluster.name })}</h3>
        <div className={css.summary}>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('activation.profile')}</span>
            <span className={css.summaryValue}>
              {profile !== undefined
                ? <span className={css.mono}>{profile.path}</span>
                : tt('activation.noProfile')}
              {profile !== undefined && profile.target !== profile.path && (
                <div className={css.hint}>{profile.target}</div>
              )}
            </span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('activation.shell')}</span>
            <span className={css.summaryValue}>{profile?.shell ?? '—'}</span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('activation.files')}</span>
            <span className={css.summaryValue + ' ' + css.mono}>
              {files.length === 0
                ? tt('detail.empty')
                : files.map(file => <div key={file}>{file}</div>)}
            </span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('activation.export')}</span>
            <span className={css.summaryValue + ' ' + css.mono}>{status.exportLine ?? '—'}</span>
          </div>
        </div>
        {otherActive && <p className={css.hint}>{tt('activation.existingActive', { name: status.clusterName ?? '' })}</p>}
        {status.existingKubeconfigLine !== undefined && (
          <p className={css.hint}>{tt('activation.existingKubeconfig', { line: status.existingKubeconfigLine })}</p>
        )}
        <p className={css.hint}>{tt('activation.overrideHint')}</p>
        <p className={css.hint}>{tt('activation.newShellHint')}</p>
        {!status.supported && <p className={css.formError} role="alert">{tt('activation.bar.unsupported')}</p>}
        {status.supported && !profileReady && <p className={css.formError} role="alert">{tt('activation.noProfile')}</p>}
        <p className={css.hint}>{tt('activation.manualHint')}</p>
        {stale && <p className={css.formError} role="alert">{tt('activation.staleFile')}</p>}
        {error !== null && <p className={css.formError} role="alert">{error}</p>}
        <div className={css.modalFooter}>
          <button type="button" className={css.ghostButton} disabled={pending} onClick={onClose}>{tt('actions.cancel')}</button>
          <button type="button" className={css.ghostButton} disabled={disabled} onClick={() => { void submit('manual') }}>
            {tt('activation.confirmManual')}
          </button>
          <button type="button" className={css.primaryButton} disabled={disabled || !profileReady} onClick={() => { void submit('shell-profile') }}>
            {tt('activation.confirmProfile')}
          </button>
        </div>
      </div>
    </div>
  )
}
