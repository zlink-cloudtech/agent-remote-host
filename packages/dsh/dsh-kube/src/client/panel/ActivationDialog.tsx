/**
 * Activation confirmation: shows the exact files that will be exported and
 * restates that activation takes effect immediately for the Host shell
 * environment, the state file and any installed terminal hook. Activating no
 * longer writes a shell profile.
 */
import { useEffect, useState } from 'react'
import type { KubeActivationDrift, KubeActivationStatus, KubeClusterSummary } from '../../protocol.ts'
import { KubeApiError } from '../api.ts'
import { errorMessage, tt, type KubeKey } from '../locales.ts'
import css from './panel.module.css'

/** Localized copy for each drift reason. */
const DRIFT_KEYS: Record<KubeActivationDrift, KubeKey> = {
  'files-changed': 'activation.drift.files-changed',
  'cluster-missing': 'activation.drift.cluster-missing',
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
  /** Activate; rejected errors are shown inline. */
  onActivate: () => Promise<void>
  /** The status changed outside the panel: refresh and retry. */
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

  const submit = async (): Promise<void> => {
    setError(null)
    setStale(false)
    setPending(true)
    try {
      await onActivate()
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

  const disabled = busy || pending
  const files = status.files ?? []
  const otherActive = status.active && status.clusterId !== cluster.id

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" aria-label={tt('activation.title', { name: cluster.name })} onClick={event => { event.stopPropagation() }}>
        <h3 className={css.modalTitle}>{tt('activation.title', { name: cluster.name })}</h3>
        <div className={css.summary}>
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
            <span className={css.summaryValue + ' ' + css.mono}>{status.exportValue ?? '—'}</span>
          </div>
        </div>
        {otherActive && <p className={css.hint}>{tt('activation.existingActive', { name: status.clusterName ?? '' })}</p>}
        <p className={css.hint}>{tt('activation.immediateHint')}</p>
        {!status.hostEnv.enabled && <p className={css.formError} role="alert">{tt('activation.hostEnvOff')}</p>}
        {stale && <p className={css.formError} role="alert">{tt('activation.staleFile')}</p>}
        {error !== null && <p className={css.formError} role="alert">{error}</p>}
        <div className={css.modalFooter}>
          <button type="button" className={css.ghostButton} disabled={pending} onClick={onClose}>{tt('actions.cancel')}</button>
          <button type="button" className={css.primaryButton} disabled={disabled} onClick={() => { void submit() }}>
            {tt('activation.confirmActivate')}
          </button>
        </div>
      </div>
    </div>
  )
}
