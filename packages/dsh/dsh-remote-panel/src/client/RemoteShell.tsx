/**
 * The remote shell page: header, first-level kind bar and the contributed
 * page of the active kind.
 *
 * The shell owns navigation only. Each tab is a component a capability
 * package registered through the `remoteShell` service, so this file never
 * imports an SSH or Kubernetes page and stays correct with either, both or
 * neither of them installed. A contribution that is missing, still loading or
 * whose label throws degrades to the first available tab or to the empty
 * state — the shell never throws out of render.
 *
 * @module @zlink-cloudtech/dsh-remote-panel/client
 */
import { useCallback, useSyncExternalStore, type ReactElement } from 'react'
import type { RemoteShellController } from './controller.ts'
import type { RemoteShellTab } from './contract.ts'
import { tt } from './locales.ts'
import css from './remote-panel.module.css'

/** The page the layout mounts in the keyed `main` seat. */
export interface RemoteShellProps {
  /** The shell state owner (active kind, contributed tabs, panel open). */
  controller: RemoteShellController
}

/**
 * The shell's own name for a tab whose contribution cannot name itself.
 * @param id - the contributed tab id.
 * @returns the localized kind name, or the raw id for a contribution the shell
 *   does not know.
 */
function fallbackLabel(id: string): string {
  if (id === 'ssh') return tt('kind.ssh')
  if (id === 'kube') return tt('kind.kube')
  return id
}

/**
 * Resolve a contributed label at render time, as the contract requires: the
 * function is called again on every render, so a language switch reaches the
 * tab bar without remounting the panel.
 * @param tab - the contribution.
 * @returns the tab text.
 */
function tabLabel(tab: RemoteShellTab): string {
  try {
    const label = tab.label()
    if (typeof label === 'string' && label !== '') return label
  } catch {
    // A contribution's label is foreign code: a throw must not take down the
    // tab bar for every other capability.
  }
  return fallbackLabel(tab.id)
}

/**
 * The remote shell page.
 * @param props - the controller the page and the sidebar row drive.
 * @returns the shell: back control, title, kind bar and the active page.
 */
export function RemoteShell({ controller }: RemoteShellProps): ReactElement {
  const { activeKind, tabs } = useSyncExternalStore(
    useCallback(listener => controller.subscribe(listener), [controller]),
    useCallback(() => controller.getSnapshot(), [controller]),
  )
  // A kind the controller remembers but nobody contributes is not an error:
  // show the first tab that exists, exactly like the controller reports it.
  const active = tabs.find(tab => tab.id === activeKind) ?? tabs[0]
  const Active = active?.component

  return (
    <div className={css.view} data-dsh-remote-view="" data-dsh-plugin="remote">
      <div className={css.panel}>
        <div className={css.panelHeader}>
          {/* Shared hook: skins offset center-view back controls beside the collapsed mobile sidebar. */}
          <button
            type="button"
            className={`${css.ghostButton} ${css.backButton}`}
            aria-label={tt('panel.backToConversation')}
            data-dsh-center-view-back=""
            onClick={() => { controller.close() }}
          >
            <span aria-hidden="true">‹</span>
            <span>{tt('panel.backToConversation')}</span>
          </button>
          <h2 className={css.panelTitle}>{tt('panel.title')}</h2>
        </div>
        <div
          className={css.tabBar}
          role="tablist"
          aria-label={tt('panel.title')}
          data-dsh-part="kind-tab-bar"
        >
          {tabs.map(tab => {
            const selected = active?.id === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-active={selected ? '' : undefined}
                data-dsh-part="tab"
                className={css.tab}
                onClick={() => { controller.setActiveKind(tab.id) }}
              >
                {tabLabel(tab)}
              </button>
            )
          })}
        </div>
        <div className={css.panelContent}>
          {Active !== undefined ? <Active /> : (
            <div className={css.empty} data-dsh-remote-empty="">
              <p className={css.emptyTitle}>{tt('empty.title')}</p>
              <p className={css.emptyHint}>{tt('empty.hint')}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
