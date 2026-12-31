/**
 * Browser-half entry for the dsh-kube plugin — runs inside the dsh web GUI.
 *
 * Registers the dsh-kube locale dictionaries and mounts the K8s page. The
 * page reaches the GUI one of two ways:
 *
 * - contributed as one first-level tab of the remote shell (`remoteShell`
 *   client service, `dsh-remote-panel`), so SSH and K8s share one sidebar
 *   entry;
 * - or, while that shell is not loaded, as this package's own sidebar row plus
 *   its keyed `main` page — a stand-alone install keeps working.
 *
 * Exactly one of the two exists at a time: the standalone entry is registered
 * first, retired when the shell serves the tab, and restored when the shell
 * unloads.
 *
 * Failure policy: registration problems are logged, never thrown — the web
 * shell fails the whole boot when a plugin apply throws, and an external
 * plugin must not take the GUI down.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all other value exports stay internal.
 */
import type { ComponentType } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the ctx.slots merge (the renderer owns the slot registry).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the LocaleNamespaceMap merge table.
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the layout Context merge (ctx.layout).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { KubeApi } from './api.ts'
import {
  DSH_REMOTE_SHELL_API_VERSION,
  DSH_REMOTE_SHELL_SERVICE,
  type RemoteShellService,
  type RemoteShellTab,
} from './contract.ts'
import { en, setRuntimeTranslate, tt, zh, type KubeKey, type TranslateValues } from './locales.ts'
import { KubePanelController } from './panel/controller.ts'
import { KubePanelIcon, createKubePanelPage } from './panel/KubePanel.tsx'
import { reportDailyHeartbeat } from './telemetry.ts'

/** Locale namespace this plugin owns. */
const NS = 'dsh-kube'

/** Stable id of both the stand-alone panel row and the contributed tab. */
const KUBE_PANEL_ID = 'kube'

/** Row order among the shell's global panel rows while standing alone (after SSH's 40). */
const FALLBACK_PANEL_ORDER = 50

/** Tab order inside the remote shell (SSH contributes 10, K8s 20). */
const SHELL_TAB_ORDER = 20

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** dsh-kube surface copy. */
    'dsh-kube': KubeKey
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * The remote shell's tab registry, published by `dsh-remote-panel` while
     * that shell is loaded. An install without the shell never provides it, so
     * the inject scope below simply never runs and the standalone entry stays
     * the panel.
     */
    remoteShell: RemoteShellService
  }
}

/** Required services (fiber inject waiting — the runtime must be up first). */
export const inject = ['slots', 'locale', 'layout']

/** Type-only surface (export discipline: no value exports beyond the plugin contract). */
export type { KubePanelSnapshot } from './panel/controller.ts'
export type { KubePanelProps } from './panel/KubePanel.tsx'
export type { ClusterDialogProps } from './panel/ClusterDialog.tsx'
export type { ApplyDialogProps } from './panel/ApplyDialog.tsx'
export type { KubeKey } from './locales.ts'

/** The slice of ctx.slots this package uses. */
interface SlotsFace {
  inject(key: string, callback: () => () => void): () => void
  register(options: Record<string, unknown>, component: unknown): () => void
}

/**
 * Register this package's own sidebar row and keyed main page (the shell-less
 * composition). Both seats are declared by shell plugins: `ctx.slots.inject`
 * fires only once the owning entry declares them, so an absent seat simply
 * leaves the page out instead of failing boot.
 * @param ctx - client root context (service: slots).
 * @param page - the zero-prop page component to mount.
 * @returns disposer releasing both registrations.
 */
function registerOwnEntry(ctx: ClientContext, page: ComponentType): () => void {
  const slots = (ctx as unknown as { slots?: SlotsFace }).slots
  if (slots === undefined) return () => {}
  const disposers: Array<() => void> = []
  try {
    disposers.push(slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist',
      id: KUBE_PANEL_ID,
      order: FALLBACK_PANEL_ORDER,
      // The shell resolves this on every locale change, so the module-level
      // translate reads the active language at call time.
      label: () => tt('entry.label'),
    }, KubePanelIcon)))
    disposers.push(slots.inject('main', () => slots.register({
      name: 'main',
      key: KUBE_PANEL_ID,
    }, page)))
  } catch (error) {
    console.warn('[dsh-kube] fallback panel registration failed:', error)
  }
  return () => {
    for (const dispose of disposers.splice(0)) {
      try { dispose() } catch { /* the seat may already be gone */ }
    }
  }
}

/**
 * Normalize the `ctx.inject` handle to a disposer. Cordis hands back the fiber,
 * whose `dispose` settles the unload; a minimal context may hand back the
 * disposer itself, so both shapes are accepted.
 * @param injection - the value `ctx.inject` returned.
 * @returns a disposer, or a no-op when the handle exposes neither shape.
 */
function asDisposer(injection: unknown): () => void {
  if (typeof injection === 'function') return injection as () => void
  const handle = injection as { dispose?: () => Promise<void> | void } | undefined
  const dispose = handle?.dispose
  if (typeof dispose !== 'function') return () => {}
  return () => { void dispose.call(handle) }
}

/**
 * Mount the K8s page.
 * @param ctx - client root context (services: locale, slots, layout).
 */
export function apply(ctx: ClientContext): void {
  // Anonymous install heartbeat (docs/telemetry.md): one beat per browser per
  // UTC day, package name only, silent failure.
  reportDailyHeartbeat([{ name: '@zlink-cloudtech/dsh-kube' }])

  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, { zh, en })
    } catch {
      return () => {}
    }
  }, 'dsh-kube: dictionaries')

  // Wire the SDK translate seat into the module-level tt: the sidebar label and
  // the panel copy then follow the Language setting without a reload.
  try {
    const seat = ctx.locale.bind(NS) as unknown as (key: KubeKey, values?: TranslateValues) => string
    setRuntimeTranslate(seat)
  } catch { /* locale missing: the document-language fallback stays */ }

  const controller = new KubePanelController()
  const api = new KubeApi()
  const page = createKubePanelPage(controller, api)

  let closing = false
  let fallback: (() => void) | undefined

  const installOwnEntry = (): void => {
    if (fallback !== undefined) return
    try {
      fallback = registerOwnEntry(ctx, page)
    } catch (error) {
      console.warn('[dsh-kube] standalone panel entry failed:', error)
    }
  }

  const removeOwnEntry = (): void => {
    const dispose = fallback
    fallback = undefined
    if (dispose === undefined) return
    try {
      dispose()
    } catch (error) {
      console.warn('[dsh-kube] standalone panel entry teardown failed:', error)
    }
  }

  // The standalone entry comes first: without a shell it is the whole page,
  // and it stays the fallback the contribution retires and re-installs.
  installOwnEntry()

  // With the remote shell present the K8s page becomes one of its first-level
  // tabs and this package's own row stands down; if the shell unloads, the
  // standalone entry comes back. The face is injected lazily because the shell
  // is a separate, optional plugin.
  let injection: unknown = undefined
  try {
    injection = ctx.inject([DSH_REMOTE_SHELL_SERVICE], scope => {
      let disposeTab: (() => void) | undefined
      try {
        const shell = scope.remoteShell
        if (shell.apiVersion !== DSH_REMOTE_SHELL_API_VERSION) {
          console.warn('[dsh-kube] remote shell speaks contract version', shell.apiVersion, '— keeping the standalone panel entry')
          return () => {}
        }
        const tab: RemoteShellTab = {
          id: KUBE_PANEL_ID,
          order: SHELL_TAB_ORDER,
          // Resolved at render time, so a language switch needs no remount.
          label: () => tt('entry.label'),
          component: page,
        }
        disposeTab = shell.register(tab)
        // The shell owns the entry row now: retire ours so the sidebar shows
        // one remote row instead of two.
        removeOwnEntry()
      } catch (error) {
        console.warn('[dsh-kube] remote shell contribution failed:', error)
        return () => {}
      }
      return () => {
        try {
          disposeTab?.()
        } catch (error) {
          console.warn('[dsh-kube] remote shell tab removal failed:', error)
        }
        disposeTab = undefined
        // The shell went away: without the standalone entry the page would be
        // unreachable, so put it back.
        if (!closing) installOwnEntry()
      }
    })
  } catch (error) {
    console.warn('[dsh-kube] remote shell inject failed:', error)
  }

  const stopInjection = asDisposer(injection)
  ctx.effect(() => () => {
    closing = true
    try {
      stopInjection()
    } catch (error) {
      console.warn('[dsh-kube] remote shell inject teardown failed:', error)
    }
    removeOwnEntry()
  }, 'dsh-kube: ui mounts')
}
