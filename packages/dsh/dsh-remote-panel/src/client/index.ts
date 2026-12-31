/**
 * Browser-half entry for the remote shell — runs inside the dsh web GUI.
 *
 * Publishes the client service `remoteShell` and mounts the two DOM surfaces:
 * the single sidebar row (toggles the panel) and the shell page in the center
 * column. Capability packages contribute their first-level tabs through the
 * service instead of importing this package, so the shell stays correct with
 * either, both or neither of them installed.
 *
 * Failure policy: service provisioning and DOM mounting problems are logged,
 * never thrown — the web shell fails the whole boot when a plugin apply throws,
 * and an external plugin must not take the GUI down. A shell that cannot seat
 * itself simply leaves each capability on the entry it registered for itself.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all value exports stay internal.
 *
 * @module @zlink-cloudtech/dsh-remote-panel/client
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the ctx.slots merge (the renderer owns the slot registry).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the LocaleNamespaceMap merge table.
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  DSH_REMOTE_SHELL_API_VERSION,
  DSH_REMOTE_SHELL_SERVICE,
  type RemoteShellService,
  type RemoteShellTab,
} from './contract.ts'
import { REMOTE_PANEL_ID, RemoteShellController } from './controller.ts'
import { en, setRuntimeTranslate, zh, type RemotePanelKey } from './locales.ts'
import { registerRemotePanel } from './native-panel.tsx'
import { reportDailyHeartbeat } from './telemetry.ts'

/** Locale namespace this plugin owns. */
const NS = 'dsh-remote-panel'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** dsh-remote-panel shell copy. */
    'dsh-remote-panel': RemotePanelKey
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The remote shell face a capability package contributes its page to. */
    remoteShell: RemoteShellService
  }
}

/**
 * Required services (fiber inject waiting — the runtime must be up first).
 * `layout` is what turns the sidebar row into a center-column selection.
 */
export const inject = ['slots', 'locale', 'layout']

/** Type-only surface (export discipline: no value exports beyond the plugin contract). */
export type { RemoteKind, RemoteShellSnapshot } from './controller.ts'
export type { RemoteShellService, RemoteShellTab } from './contract.ts'
export type { RemotePanelKey } from './locales.ts'

/** The parts of the layout service the shell needs; absent members mean a shell without that seat. */
interface LayoutFace {
  /** Select the main panel, or null to hand the column back to the conversation. */
  selectPanel?(panelId: string | null): void
  /** Root-scoped panel selection the shell reconciles itself against. */
  panelInfo?: {
    subscribe(listener: () => void): () => void
    getSnapshot(): { activePanelId: unknown }
  }
}

/**
 * Read the layout face without assuming it is up: the client context resolves
 * the service lazily and its accessors throw before the layout root mounts.
 * @param ctx - client root context.
 * @returns the face, or undefined while the layout is not available.
 */
function layoutFace(ctx: ClientContext): LayoutFace | undefined {
  try {
    return (ctx as unknown as { get?(name: string): unknown }).get?.('layout') as LayoutFace | undefined
  } catch {
    return undefined
  }
}

/**
 * Mount the remote shell.
 * @param ctx - client root context (services: slots, locale, layout).
 */
export function apply(ctx: ClientContext): void {
  // Anonymous install heartbeat (docs/telemetry.md): one beat per browser per
  // UTC day, package name only, silent failure.
  reportDailyHeartbeat([{ name: '@zlink-cloudtech/dsh-remote-panel' }])

  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, { zh, en })
    } catch {
      return () => {}
    }
  }, 'dsh-remote-panel: dictionaries')

  // Wire the SDK translate seat into the module-level tt (sidebar row and
  // other plain callers): reads the active locale at call time, so they follow
  // the Language setting without a reload.
  try {
    setRuntimeTranslate(ctx.locale.bind(NS))
  } catch {
    // locale service missing: the document-language fallback stays.
  }

  // Panel navigation belongs to the layout service: the shell asks it to
  // select its own panel id (or the conversation) instead of taking over the
  // center column at the DOM level. The lookup stays lazy so a selection issued
  // before the service settles still lands once it does.
  const controller = new RemoteShellController({
    panel: {
      select: panelId => { layoutFace(ctx)?.selectPanel?.(panelId) },
    },
  })

  // The face capability packages contribute through. `register` keeps the tab
  // set ordered and idempotent; the disposer removes only its own contribution,
  // so a rebuild that registers first and disposes second cannot drop the new
  // tab.
  const service: RemoteShellService = {
    apiVersion: DSH_REMOTE_SHELL_API_VERSION,
    register(tab: RemoteShellTab): () => void {
      controller.addTab(tab)
      return () => { controller.removeTab(tab.id, tab) }
    },
  }

  // Published inside an effect so unloading the shell retracts the service and
  // releases every capability's inject scope: they fall back to their own
  // sidebar entries instead of pointing at a shell that is gone.
  try {
    ctx.effect(() => ctx.provide(DSH_REMOTE_SHELL_SERVICE, service), 'dsh-remote-panel: service')
  } catch (error) {
    console.warn('[dsh-remote-panel] remoteShell service provisioning failed:', error)
  }

  const disposers: Array<() => void> = []
  try {
    disposers.push(registerRemotePanel(ctx, controller))
    // The layout's panel selection is reconciled back into the controller, so
    // the shell follows the user clicking another panel row (and closes itself
    // when the layout drops its id).
    const face = layoutFace(ctx)
    if (face?.panelInfo !== undefined) {
      const panelInfo = face.panelInfo
      const sync = (): void => {
        const active = panelInfo.getSnapshot().activePanelId
        controller.syncPanelSelection(active === REMOTE_PANEL_ID ? REMOTE_PANEL_ID : null)
      }
      sync()
      disposers.push(panelInfo.subscribe(sync))
    }
  } catch (error) {
    // Registration failures degrade the shell, never the GUI.
    console.warn('[dsh-remote-panel] panel registration failed:', error)
  }
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) dispose()
  }, 'dsh-remote-panel: ui mounts')
}
