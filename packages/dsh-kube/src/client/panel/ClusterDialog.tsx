/**
 * Cluster dialog: create/edit one registered cluster. A fixed backdrop with a
 * centered card; Escape and backdrop clicks close it.
 *
 * Only the registration is edited here — a name, 1–8 kubeconfig paths and an
 * optional note. No file content is ever read or shown: the paths are
 * metadata, not credentials, so they are always submitted as typed.
 */
import { useEffect, useState } from 'react'
import type { KubeClusterSummary } from '../../protocol.ts'
import type { KubeApi } from '../api.ts'
import { errorMessage, tt } from '../locales.ts'
import css from './panel.module.css'

/** Longest accepted cluster name. */
const MAX_NAME_LENGTH = 64

/** Most kubeconfig paths one cluster may register. */
const MAX_PATHS = 8

/** Cluster dialog props. */
export interface ClusterDialogProps {
  /** The API client the dialog saves through. */
  api: KubeApi
  /** The cluster being edited; null/undefined means create. */
  editing?: KubeClusterSummary | null
  /** Close without saving. */
  onClose: () => void
  /** Called with the created/updated cluster once the Host accepted it. */
  onSaved: (cluster: KubeClusterSummary) => void
}

/** The staged form values. */
interface ClusterForm {
  name: string
  paths: string
  description: string
}

/** Initial form state from the edited cluster, when any. */
function blankOf(editing: KubeClusterSummary | null | undefined): ClusterForm {
  return {
    name: editing?.name ?? '',
    paths: (editing?.kubeconfigPaths ?? []).join('\n'),
    description: editing?.description ?? '',
  }
}

/** Split the textarea into trimmed, non-empty path lines. */
function splitPaths(text: string): string[] {
  return text.split('\n').map(line => line.trim()).filter(line => line !== '')
}

/** The create/edit cluster modal. */
export function ClusterDialog({ api, editing, onClose, onSaved }: ClusterDialogProps) {
  const [form, setForm] = useState<ClusterForm>(() => blankOf(editing))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [onClose])

  const set = <K extends keyof ClusterForm>(key: K, value: ClusterForm[K]): void => {
    setForm(previous => ({ ...previous, [key]: value }))
  }

  const save = async (): Promise<void> => {
    const name = form.name.trim()
    const paths = splitPaths(form.paths)
    if (name === '') {
      setError(tt('form.required'))
      return
    }
    if (name.length > MAX_NAME_LENGTH) {
      setError(tt('form.nameTooLong'))
      return
    }
    if (paths.length === 0) {
      setError(tt('form.required'))
      return
    }
    if (paths.length > MAX_PATHS) {
      setError(tt('form.tooManyPaths'))
      return
    }
    const description = form.description.trim()
    setSaving(true)
    setError(null)
    try {
      const saved = editing != null
        ? await api.updateCluster(editing.id, { name, kubeconfigPaths: paths, description })
        : await api.createCluster({ name, kubeconfigPaths: paths, description })
      onSaved(saved)
    } catch (cause) {
      // The Host names the real problem (duplicate name, unreadable path, a
      // version mismatch...); show it inline instead of replacing it with copy.
      setError(errorMessage(cause))
      setSaving(false)
    }
  }

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" aria-label={editing != null ? tt('form.title.edit', { name: editing.name }) : tt('form.title.create')} onClick={event => { event.stopPropagation() }}>
        <h3 className={css.modalTitle}>{editing != null ? tt('form.title.edit', { name: editing.name }) : tt('form.title.create')}</h3>
        <label className={css.field}>
          <span className={css.fieldLabel}>{tt('form.name')}</span>
          <input className={css.input} value={form.name} disabled={saving} onChange={event => { set('name', event.target.value) }} />
          <span className={css.hint}>{tt('form.nameHint')}</span>
        </label>
        <label className={css.field}>
          <span className={css.fieldLabel}>{tt('form.paths')}</span>
          <textarea
            className={`${css.input} ${css.pathsInput}`}
            value={form.paths}
            disabled={saving}
            placeholder={'~/.kube/config' + '\n' + '~/.kube/configs' + '\n' + '/etc/kubernetes/admin.conf'}
            onChange={event => { set('paths', event.target.value) }}
          />
          <span className={css.hint}>{tt('form.pathsHint')}</span>
        </label>
        <label className={css.field}>
          <span className={css.fieldLabel}>{tt('form.description')}</span>
          <input className={css.input} value={form.description} disabled={saving} onChange={event => { set('description', event.target.value) }} />
        </label>
        {error !== null && <p className={css.formError} role="alert">{error}</p>}
        <div className={css.modalFooter}>
          <button type="button" className={css.ghostButton} disabled={saving} onClick={onClose}>{tt('actions.cancel')}</button>
          <button type="button" className={css.primaryButton} disabled={saving} onClick={() => { void save() }}>{tt('actions.save')}</button>
        </div>
      </div>
    </div>
  )
}
