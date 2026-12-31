/**
 * Apply / restore confirmation dialog.
 *
 * Switching the active context rewrites the user's global kubeconfig: every
 * terminal they open afterwards follows it. The dialog therefore restates the
 * side effect (which file is written, and that a failure rolls the backup in)
 * before the one click that performs it. Undo reuses the same dialog in
 * restore mode, so both paths carry the same explanation and the same
 * stale-file handling.
 */
import { useEffect, useState } from 'react'
import type { KubeContextRow } from '../../protocol.ts'
import { KubeApiError } from '../api.ts'
import { errorMessage, tt } from '../locales.ts'
import css from './panel.module.css'

/** Which write the dialog confirms. */
export type ApplyDialogMode = 'apply' | 'restore'

/** Apply / restore dialog props. */
export interface ApplyDialogProps {
  /** Switch to a new context, or restore the newest backup. */
  mode: ApplyDialogMode
  /** The merged view's current context, when one is set. */
  current?: string
  /** The context row a switch targets (apply mode). */
  target?: KubeContextRow
  /** The context a backup restores, when the backup recorded one (restore mode). */
  restoreTo?: string
  /** The file the Host writes (the first file of the merged list). */
  writeTarget: string
  /** When the backup was taken, in ms (restore mode). */
  backupAt?: number
  /** Whether a request is already in flight. */
  busy: boolean
  /**
   * Perform the write. The panel reads its snapshot at call time, so a retry
   * after a stale-file refresh uses the fresh one.
   */
  onSubmit: () => Promise<void>
  /** The file changed outside the panel: refresh and let the user retry. */
  onStale: () => void
  /** Close without writing. */
  onClose: () => void
}

/**
 * Local, locale-independent timestamp (YYYY-MM-DD HH:mm) for a backup.
 * @param at - milliseconds since the epoch.
 * @returns the formatted local time.
 */
function formatTime(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The confirmation modal shared by apply and restore. */
export function ApplyDialog({
  mode,
  current,
  target,
  restoreTo,
  writeTarget,
  backupAt,
  busy,
  onSubmit,
  onStale,
  onClose,
}: ApplyDialogProps) {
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
      await onSubmit()
      onClose()
    } catch (cause) {
      // A stale file is not a failed write: the Host refused to overwrite an
      // external edit. Say so, refresh behind the dialog, and let the user
      // confirm again against the fresh snapshot.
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

  const targetName = mode === 'restore' ? restoreTo : target?.name
  const title = mode === 'restore'
    ? tt('apply.restoreTitle', { at: formatTime(backupAt ?? Date.now()) })
    : tt('apply.title')
  const disabled = busy || pending

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" aria-label={title} onClick={event => { event.stopPropagation() }}>
        <h3 className={css.modalTitle}>{title}</h3>
        <div className={css.summary}>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('apply.current')}</span>
            <span className={css.summaryValue}>{current !== undefined && current !== '' ? <span className={css.mono}>{current}</span> : tt('apply.none')}</span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('apply.target')}</span>
            <span className={css.summaryValue}>
              {targetName !== undefined && targetName !== ''
                ? <span className={css.mono}>{targetName}</span>
                : tt('apply.none')}
              {mode === 'apply' && target !== undefined && (
                <div className={css.hint}>{tt('apply.targetMeta', { cluster: target.cluster, user: target.user })}</div>
              )}
            </span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('apply.writeTarget')}</span>
            <span className={`${css.summaryValue} ${css.mono}`}>{writeTarget}</span>
          </div>
        </div>
        <p className={css.hint}>{mode === 'restore' ? tt('apply.restoreHint') : tt('apply.preserveHint')}</p>
        {stale && <p className={css.formError} role="alert">{tt('apply.staleFile')}</p>}
        {error !== null && <p className={css.formError} role="alert">{error}</p>}
        <div className={css.modalFooter}>
          <button type="button" className={css.ghostButton} disabled={pending} onClick={onClose}>{tt('actions.cancel')}</button>
          <button type="button" className={css.primaryButton} disabled={disabled} onClick={() => { void submit() }}>
            {mode === 'restore' ? tt('actions.restoreConfirm') : tt('actions.applyConfirm')}
          </button>
        </div>
      </div>
    </div>
  )
}
