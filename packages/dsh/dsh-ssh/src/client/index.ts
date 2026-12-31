/**
 * Browser-half entry for the dsh-ssh plugin — runs inside the dsh web GUI.
 *
 * Registers the dsh-ssh locale dictionaries and mounts the panel: the SSH page
 * is contributed to the remote shell (`dsh-remote-panel`) when that shell is
 * installed, and otherwise registered as this package's own sidebar row plus
 * keyed center-column page. Failure policy: mounting problems are logged, never
 * thrown — the web shell fails the whole boot when a plugin apply throws, and an
 * external plugin must not take the GUI down.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all value exports stay internal.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the shared-forms Context merge (ctx.configForms).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the ctx.slots merge (the renderer owns the slot registry since 0.1.2).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the LocaleNamespaceMap merge table.
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { SshApi } from './api.ts'
import { en, zh, type SshKey } from './locales.ts'
import { registerSshContribution, registerSshPanel } from './native-panel.tsx'
import { PanelController, SSH_PANEL_ID } from './panel/controller.ts'
import type { TerminalFontSource } from './panel/helpers.ts'
import { setRuntimeTranslate } from './panel/helpers.ts'
import { bindSettingsReader } from './settings-binding.ts'
import { reportDailyHeartbeat } from './telemetry.ts'

/** Locale namespace this plugin owns. */
const NS = 'dsh-ssh'

/**
 * Family settings namespace the terminal-font preference is addressed by
 * (issue #577); dsh-web-settings maps it to the owning profile entry id.
 */
const SETTINGS_NS = 'dsh-ssh'

/** The dsh-ssh settings section the browser half reads. */
interface SshClientSettings {
  /** User-configured xterm fontFamily; empty/undefined means the CSS chain. */
  terminalFontFamily?: string
}

/** The one field this plugin's own Config schema declares (its entry identity on the shared settings surface). */
const TERMINAL_FONT_FIELD = 'terminalFontFamily' satisfies keyof SshClientSettings

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** dsh-ssh surface copy. */
    'dsh-ssh': SshKey
  }
}

/** Required services (fiber inject waiting — the runtime must be up first). */
export const inject = ['slots', 'locale', 'configForms', 'layout']

/** Type-only surface (export discipline: no value exports beyond the plugin contract). */
export type { PanelControllerSnapshot } from './panel/controller.ts'
export type { SshPanelProps } from './panel/SshPanel.tsx'
export type { HostsTabProps } from './panel/HostsTab.tsx'
export type { HostFormDialogProps } from './panel/HostFormDialog.tsx'
export type { TerminalTabProps } from './panel/TerminalTab.tsx'
export type { TransferTabProps } from './panel/TransferTab.tsx'
export type { TunnelsTabProps } from './panel/TunnelsTab.tsx'
export type { ClusterTabProps } from './panel/ClusterTab.tsx'
export type { SshKey } from './locales.ts'

/**
 * The face every SSH panel registration draws on, built once per apply: the
 * controller, the API client and the live terminal-font source. Both entries
 * (standalone and contributed) paint the same page from it, so the tab and
 * terminal state survive a re-registration.
 */
interface SshPanelFace {
  /** The view-state owner the page and the standalone row drive. */
  controller: PanelController
  /** The SSH API client every tab operates through. */
  api: SshApi
  /** Live terminal-font setting source (issue #577). */
  terminalFont: TerminalFontSource
  /** Release the settings binding backing {@link terminalFont}. */
  dispose(): void
}

/**
 * Build the panel face.
 *
 * Panel navigation belongs to the layout service: the controller asks it to
 * select this panel id (or the conversation) instead of taking over the center
 * column at the DOM level. The lookup stays lazy so a selection issued before
 * the service settles still lands once it does, and the face throws by contract
 * before the layout root entry mounts, which the controller tolerates.
 * @param ctx - client root context (services: configForms, layout).
 * @returns the face plus the release of its settings binding.
 */
function createSshPanelFace(ctx: ClientContext): SshPanelFace {
  const controller = new PanelController({
    panel: {
      select: panelId => {
        const layout = (ctx as unknown as { get?(name: string): unknown }).get?.('layout') as { selectPanel?: (id: string | null) => void } | undefined
        layout?.selectPanel?.(panelId)
      },
    },
  })
  const api = new SshApi()
  // Live terminal-font preference (issue #577): the field lives in this
  // plugin's own profile entry, whose settings page the Host generates from
  // the plugin Config schema; the panel re-applies a change to open terminals
  // without a reconnect.
  const settings = bindSettingsReader<SshClientSettings>(ctx, SETTINGS_NS, TERMINAL_FONT_FIELD)
  const terminalFont: TerminalFontSource = {
    get: () => {
      const snapshot = settings.getSnapshot()
      return snapshot.status === 'ready' ? snapshot.value?.terminalFontFamily : undefined
    },
    subscribe: (listener) => settings.subscribe(listener),
  }
  return {
    controller,
    api,
    terminalFont,
    dispose: () => { settings.dispose() },
  }
}

/**
 * Mirror the layout's panel selection back into the controller, so the panel
 * follows the user clicking another panel row.
 *
 * Bound only while the standalone entry exists: once the remote shell owns the
 * SSH page the shell carries the selection, and the controller must not treat
 * the shell's panel id as this plugin's.
 * @param ctx - client root context (layout service, looked up lazily).
 * @param controller - the controller the selection is written back to.
 * @returns disposer removing the subscription.
 */
function bindPanelSelection(ctx: ClientContext, controller: PanelController): () => void {
  try {
    const layoutFace = (ctx as unknown as { get?(name: string): unknown }).get?.('layout') as {
      panelInfo?: { subscribe(listener: () => void): () => void; getSnapshot(): { activePanelId: unknown } }
    } | undefined
    const panelInfo = layoutFace?.panelInfo
    if (panelInfo === undefined) return () => {}
    const sync = (): void => {
      const active = panelInfo.getSnapshot().activePanelId
      controller.syncPanelSelection(active === SSH_PANEL_ID ? SSH_PANEL_ID : null)
    }
    sync()
    return panelInfo.subscribe(sync)
  } catch (error) {
    console.warn('[dsh-ssh] layout selection mirror failed:', error)
    return () => {}
  }
}

/**
 * Install the standalone entry: this package's own sidebar row, its keyed main
 * page and the layout selection mirror that keeps it following the layout while
 * it is this package's own panel (the remote shell carries the selection when
 * the page is contributed instead).
 * @param ctx - client root context (services: slots, layout).
 * @param face - the controller, API client and font source of the page.
 * @returns disposer removing the entry and its selection subscription.
 */
function installStandaloneEntry(ctx: ClientContext, face: SshPanelFace): () => void {
  const disposeEntry = registerSshPanel(ctx, face.controller, face.api, face.terminalFont)
  const disposeSelection = bindPanelSelection(ctx, face.controller)
  return () => {
    disposeSelection()
    disposeEntry()
  }
}

/**
 * Mount the SSH panel.
 * @param ctx - client root context (locale service).
 */
export function apply(ctx: ClientContext): void {
  // Anonymous install heartbeat (docs/telemetry.md): one beat per browser per
  // UTC day, package name only, silent failure.
  reportDailyHeartbeat([{ name: '@zlink-cloudtech/dsh-ssh' }])

  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, { zh, en })
    } catch {
      return () => {}
    }
  }, 'dsh-ssh: dictionaries')

  // Wire the SDK translate seat into the module-level tt (sidebar row and
  // other plain-DOM callers): reads the active locale at call time, so they
  // follow the Language setting without a reload.
  try { setRuntimeTranslate(ctx.locale.bind(NS)) } catch { /* locale missing: document-language fallback stays */ }

  const face = createSshPanelFace(ctx)
  // Entry first, contribution second (the capability-package contract): the
  // standalone row and page are what a shell-less install shows, and
  // registerSshContribution retires them the moment a remote shell serves the
  // SSH tab and re-installs them when the shell goes away. The layout selection
  // mirror is bound with the entry for the same reason — the shell owns the
  // selection while the page is contributed.
  const disposePanel = registerSshContribution(ctx, face, {
    mountOwnEntry: () => installStandaloneEntry(ctx, face),
  })
  ctx.effect(() => () => {
    try {
      disposePanel()
    } catch (error) {
      console.warn('[dsh-ssh] panel teardown failed:', error)
    }
    face.dispose()
  }, 'dsh-ssh: ui mounts')
}
