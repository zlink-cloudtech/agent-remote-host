/**
 * Terminal-hook confirmation: installs or updates the one-time shell hook
 * block in the detected shell startup file (zsh .zshenv, bash .bashrc, fish
 * config.fish), or removes it. A legacy export block found in a profile is
 * migrated out on install.
 */
import { useEffect, useState } from 'react'
import type { KubeActivationStatus, KubeFileSnapshot } from '../../protocol.ts'
import { KubeApiError } from '../api.ts'
import { errorMessage, tt } from '../locales.ts'
import css from './panel.module.css'

/** Hook dialog props. */
export interface HookDialogProps {
  /** Install/update the hook, or remove it. */
  mode: 'install' | 'uninstall'
  /** The activation status holding the hook and legacy descriptions. */
  status: KubeActivationStatus
  /** Whether another panel action is in flight. */
  busy: boolean
  /** Install/update with the echoed snapshots. */
  onInstall: (profile: KubeFileSnapshot | undefined, legacy: KubeFileSnapshot | undefined) => Promise<void>
  /** Remove the hook with the echoed snapshot. */
  onUninstall: (profile: KubeFileSnapshot | undefined) => Promise<void>
  /** The file changed outside the panel: refresh the status and retry. */
  onStale: () => void
  /** Close without changing anything. */
  onClose: () => void
}

/** The terminal-hook confirmation modal. */
export function HookDialog({ mode, status, busy, onInstall, onUninstall, onStale, onClose }: HookDialogProps) {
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

  const hook = status.hook
  const legacy = status.legacy
  const blocked = hook.state === 'unsupported' || hook.state === 'ambiguous' || hook.writable === false

  const submit = async (): Promise<void> => {
    setError(null)
    setStale(false)
    setPending(true)
    try {
      if (mode === 'install') await onInstall(hook.snapshot, legacy?.snapshot)
      else await onUninstall(hook.snapshot)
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

  const disabled = busy || pending || blocked || (mode === 'uninstall' && hook.state !== 'installed' && hook.state !== 'outdated')

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" aria-label={tt(mode === 'install' ? 'hook.title.install' : 'hook.title.uninstall')} onClick={event => { event.stopPropagation() }}>
        <h3 className={css.modalTitle}>{tt(mode === 'install' ? 'hook.title.install' : 'hook.title.uninstall')}</h3>
        <div className={css.summary}>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('hook.path')}</span>
            <span className={css.summaryValue}>
              <span className={css.mono}>{hook.path ?? '—'}</span>
              {hook.exists === false && <div className={css.hint}>{tt('hook.willCreate')}</div>}
            </span>
          </div>
          <div className={css.summaryRow}>
            <span className={css.summaryLabel}>{tt('hook.shell')}</span>
            <span className={css.summaryValue}>{hook.shell ?? '—'}</span>
          </div>
        </div>
        {mode === 'install' && hook.preview !== undefined && (
          <>
            <p className={css.hint}>{tt('hook.preview')}</p>
            <pre className={css.mono} data-dsh-part="hook-preview">{hook.preview}</pre>
          </>
        )}
        {mode === 'install' && hook.existingKubeconfigLine !== undefined && (
          <p className={css.hint}>{tt('hook.existingKubeconfig', { line: hook.existingKubeconfigLine })}</p>
        )}
        {mode === 'install' && legacy !== undefined && (
          <p className={css.hint}>{tt('hook.existingLegacy', { path: legacy.path })}</p>
        )}
        {hook.state === 'ambiguous' && <p className={css.formError} role="alert">{tt('hook.ambiguousHint')}</p>}
        {hook.state === 'unsupported' && <p className={css.formError} role="alert">{tt('hook.state.unsupported')}</p>}
        <p className={css.hint}>{tt(mode === 'install' ? 'hook.installHint' : 'hook.uninstallHint', { path: hook.path ?? '' })}</p>
        {stale && <p className={css.formError} role="alert">{tt('hook.stale')}</p>}
        {error !== null && <p className={css.formError} role="alert">{error}</p>}
        <div className={css.modalFooter}>
          <button type="button" className={css.ghostButton} disabled={pending} onClick={onClose}>{tt('actions.cancel')}</button>
          <button type="button" className={css.primaryButton} disabled={disabled} onClick={() => { void submit() }}>
            {tt(mode === 'install' ? 'hook.confirmInstall' : 'hook.confirmUninstall')}
          </button>
        </div>
      </div>
    </div>
  )
}
