/**
 * Native panel registration for the SSH panel.
 *
 * The panel is an official-style center-column page, not a DOM takeover: it
 * contributes a row into the sidebar shell's own global panel list
 * (`sidebar.panellist`) and its page into the layout's keyed `main` slot. The
 * shell then owns the row box, the label, the active highlight, the collapsed
 * rail and the panel switch, exactly as it does for the shipped Plugins and
 * Schedule pages and for the task board and the skill center.
 *
 * Two ways in, one page:
 *
 * - the standalone entry ({@link registerSshPanel}) is the whole panel on an
 *   install without the remote shell — one sidebar row plus the keyed `main`
 *   page;
 * - the contribution ({@link registerSshContribution}) hands the same page to
 *   `dsh-remote-panel`, which owns the single sidebar entry and the first-level
 *   tabs. The standalone entry is retired while the shell serves the tab and
 *   restored when the shell goes away, so exactly one way in exists at a time.
 *
 * Both registrations go through `ctx.slots.inject`, which fires only once the
 * owning shell entry has declared the seat: load order between this plugin and
 * ui-layout / ui-sidebar therefore does not matter, and neither does a shell
 * that cannot serve the seats (the callback simply never runs).
 *
 * The terminal's PTY shell lives on the host and outlives this page (see
 * engine/terminal-sessions.ts), so the layout unmounting a deselected page
 * costs the view its xterm instance, not the remote session: the terminal tab
 * reattaches by session id when the page mounts again.
 *
 * @module @zlink-cloudtech/dsh-client-ssh/client
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SshApi } from './api.ts'
import {
  DSH_REMOTE_SHELL_API_VERSION,
  DSH_REMOTE_SHELL_SERVICE,
  type RemoteShellService,
  type RemoteShellTab,
} from './contract.ts'
import { SSH_PANEL_ID, type PanelController } from './panel/controller.ts'
import { tt, type TerminalFontSource } from './panel/helpers.ts'
import { SshPanel } from './panel/SshPanel.tsx'
import css from './panel/panel.module.css'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * The remote shell's tab registry, published by `dsh-remote-panel` while
     * that shell is loaded. An install without the shell never provides it, so
     * the inject scope of {@link registerSshContribution} simply never runs and
     * the standalone entry stays the panel.
     */
    remoteShell: RemoteShellService
  }
}

/** The panel id shared by the sidebar row and the main-slot occupant. */
export { SSH_PANEL_ID }

/** Row order among the shell's global panel rows (Plugins 0, Schedule 10, board 20, skill center 30). */
const PANEL_ORDER = 40

/** Tab order inside the remote shell: SSH first, the K8s tab after it. */
const REMOTE_TAB_ORDER = 10

/**
 * The sidebar row glyph the shell asks for at its own size and active state.
 * The shell owns the button, label, tooltip and rail geometry; this component
 * draws only the glyph, like every other panel row.
 *
 * The glyph carries `data-dsh-panel-entry` because it is the only DOM this
 * panel's own code owns inside that shell-owned row: the L2 contract (skins)
 * resolves which row belongs to which plugin through it, since the shell
 * stamps no per-entry hook of its own (see contracts/semantic-attrs-v1.md).
 * @param props - the shell's icon share: square edge and selection state.
 * @returns the decorative terminal glyph.
 */
export function SshPanelIcon({ size }: { size: number; active: boolean }): React.ReactElement {
  return (
    <svg
      data-dsh-panel-entry={SSH_PANEL_ID}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.75" />
      <path d="M4.25 5.25l2.75 2.75-2.75 2.75" />
      <path d="M8.5 10.75h3.25" />
    </svg>
  )
}

/**
 * The main-slot page. The layout mounts it only while this panel is selected
 * (or the remote shell mounts it while its SSH tab is active); the wrapper
 * carries the pinned `data-dsh-ssh-view` semantic anchor (L2 contract, skins)
 * the takeover container used to own.
 * @param props - this entry's injected face plus the hosting flags the remote
 *   shell contribution passes.
 * @returns the SSH panel page.
 */
export function SshPanelPage({ controller, api, terminalFont, embedded, active }: {
  controller: PanelController
  api: SshApi
  terminalFont?: TerminalFontSource
  /** Render without the panel header: the remote shell owns the page chrome. */
  embedded?: boolean
  /** Whether the hosting surface is visible; defaults to the controller flag. */
  active?: boolean
}): React.ReactElement {
  return (
    <div className={css.view} data-dsh-ssh-view="" data-dsh-plugin="ssh">
      <SshPanel controller={controller} api={api} terminalFont={terminalFont} embedded={embedded} active={active} />
    </div>
  )
}

/** The injected face both registrations receive. */
interface PanelFace {
  controller: PanelController
  api: SshApi
  terminalFont?: TerminalFontSource
}

/**
 * Register the SSH panel's sidebar row and center-column page.
 *
 * Both seats are declared by shell plugins this package does not depend on at
 * runtime, so each registration is wrapped in `ctx.slots.inject`: the callback
 * runs only after the owning entry declares the seat, and a shell that never
 * declares it leaves the panel simply absent instead of failing boot.
 * @param ctx - client root context (services: slots).
 * @param controller - the controller the page and the row drive.
 * @param api - the SSH API client the page operates through.
 * @param terminalFont - live terminal-font setting source (issue #577).
 * @returns disposer releasing both registrations.
 */
export function registerSshPanel(
  ctx: ClientContext,
  controller: PanelController,
  api: SshApi,
  terminalFont?: TerminalFontSource,
): () => void {
  const slots = ctx.slots as {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  const disposers: Array<() => void> = []

  disposers.push(slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist',
    id: SSH_PANEL_ID,
    order: PANEL_ORDER,
    // The shell resolves this through resolveSlotLabel on every locale change,
    // so the module-level translate reads the active language at call time.
    label: () => tt('entry.label'),
  }, SshPanelIcon)))

  disposers.push(slots.inject('main', () => slots.register({
    name: 'main',
    key: SSH_PANEL_ID,
    inject: (): PanelFace => ({ controller, api, terminalFont }),
  }, SshPanelPage as never)))

  return () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
}

/**
 * Build the component the remote shell renders for its SSH tab. The shell's
 * tab contract takes a prop-less component, so the face is captured here; the
 * page is always embedded (the shell draws the header) and always active (the
 * shell mounts it only while the tab is selected).
 * @param face - this plugin's controller, API client and font source.
 * @returns the SSH tab component.
 */
function remoteTabComponent(face: PanelFace): React.ComponentType {
  return function SshRemoteTab(): React.ReactElement {
    return <SshPanelPage controller={face.controller} api={face.api} terminalFont={face.terminalFont} embedded active />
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

/** Options for {@link registerSshContribution}. */
export interface SshContributionOptions {
  /**
   * Install the standalone entry the shell-less install shows: the sidebar row
   * and the keyed `main` page (plus whatever the caller binds to them, such as
   * the layout selection mirror). Called once up front and again every time the
   * shell releases the page. Defaults to {@link registerSshPanel} over the face.
   * @returns disposer removing that entry.
   */
  mountOwnEntry?: () => () => void
}

/**
 * Contribute the SSH page to the remote shell (`dsh-remote-panel`) when it is
 * installed, and fall back to the standalone entry when it is not.
 *
 * The capability-package contract is: register the standalone entry first, then
 * `ctx.inject(['remoteShell'], ...)`. The service appearing retires the
 * standalone entry (the shell owns the single sidebar row and the first-level
 * tabs now), and the inject scope being released — the shell unloaded — puts it
 * back, so the panel is never unreachable and never appears twice.
 *
 * Every step degrades with `console.warn`: a shell that refuses the tab or a
 * contract version this build does not speak leaves the standalone entry in
 * place instead of failing the GUI boot.
 * @param ctx - client root context (services: slots, remoteShell).
 * @param face - the controller, API client and font source of the page.
 * @param options - the standalone-entry installer; see
 *   {@link SshContributionOptions}.
 * @returns disposer releasing the inject scope and any live registration.
 */
export function registerSshContribution(
  ctx: ClientContext,
  face: PanelFace,
  options: SshContributionOptions = {},
): () => void {
  const mountOwnEntry = options.mountOwnEntry
    ?? ((): (() => void) => registerSshPanel(ctx, face.controller, face.api, face.terminalFont))
  let ownEntry: (() => void) | undefined
  // Set while this registration is being torn down: the inject cleanup may run
  // after the caller disposed us (cordis settles a fiber asynchronously), and
  // re-installing the standalone entry then would leave a row behind a plugin
  // that is gone.
  let closed = false

  const installOwnEntry = (): void => {
    if (ownEntry !== undefined) return
    try {
      ownEntry = mountOwnEntry()
    } catch (error) {
      console.warn('[dsh-ssh] standalone panel entry failed:', error)
    }
  }

  const removeOwnEntry = (): void => {
    const dispose = ownEntry
    ownEntry = undefined
    if (dispose === undefined) return
    try {
      dispose()
    } catch (error) {
      console.warn('[dsh-ssh] standalone panel entry teardown failed:', error)
    }
  }

  // The standalone entry comes first: without a shell it is the whole panel,
  // and it stays the fallback the contribution retires and re-installs.
  installOwnEntry()

  let injection: unknown = undefined
  try {
    injection = ctx.inject([DSH_REMOTE_SHELL_SERVICE], scope => {
      let disposeTab: (() => void) | undefined
      try {
        const shell = scope.remoteShell
        if (shell.apiVersion !== DSH_REMOTE_SHELL_API_VERSION) {
          console.warn('[dsh-ssh] remote shell speaks contract version', shell.apiVersion, '— keeping the standalone panel entry')
          return () => {}
        }
        const tab: RemoteShellTab = {
          id: SSH_PANEL_ID,
          order: REMOTE_TAB_ORDER,
          label: () => tt('entry.label'),
          component: remoteTabComponent(face),
        }
        disposeTab = shell.register(tab)
        // The shell owns the entry row now: retire ours so the sidebar shows
        // one remote row instead of two.
        removeOwnEntry()
      } catch (error) {
        console.warn('[dsh-ssh] remote shell contribution failed:', error)
        return () => {}
      }
      return () => {
        try {
          disposeTab?.()
        } catch (error) {
          console.warn('[dsh-ssh] remote shell tab removal failed:', error)
        }
        disposeTab = undefined
        // The shell went away: without the standalone entry the panel would be
        // unreachable, so put it back.
        if (!closed) installOwnEntry()
      }
    })
  } catch (error) {
    console.warn('[dsh-ssh] remote shell inject failed:', error)
  }

  const stopInjection = asDisposer(injection)
  return () => {
    closed = true
    try {
      stopInjection()
    } catch (error) {
      console.warn('[dsh-ssh] remote shell inject teardown failed:', error)
    }
    removeOwnEntry()
  }
}
