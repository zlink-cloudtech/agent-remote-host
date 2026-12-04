/**
 * Native panel registration for the remote shell.
 *
 * The shell is an official-style center-column page, not a DOM takeover: it
 * contributes a row into the sidebar shell's own global panel list
 * (`sidebar.panellist`) and its page into the layout's keyed `main` slot. The
 * shell then owns the row box, the label, the active highlight, the collapsed
 * rail and the panel switch, exactly as it does for the shipped Plugins and
 * Schedule pages and for the task board and the skill center.
 *
 * Both registrations go through `ctx.slots.inject`, which fires only once the
 * owning shell entry has declared the seat: load order between this plugin and
 * ui-layout / ui-sidebar does not matter, and neither does a shell that cannot
 * serve the seats (the callback simply never runs). A registration failure is
 * logged and dropped — an external plugin must never take the GUI boot down.
 *
 * @module @zlink-cloudtech/dsh-remote-panel/client
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ReactElement } from 'react'
import { REMOTE_PANEL_ID, type RemoteShellController } from './controller.ts'
import { tt } from './locales.ts'
import { RemoteShell } from './RemoteShell.tsx'

/** Row order among the shell's global panel rows (Plugins 0, Schedule 10, board 20, skill center 30, SSH 40). */
const PANEL_ORDER = 40

/**
 * The sidebar row glyph the shell asks for at its own size and active state.
 * The shell owns the button, label, tooltip and rail geometry; this component
 * draws only the glyph, like every other panel row.
 *
 * The glyph carries `data-dsh-panel-entry` because it is the only DOM this
 * shell's own code owns inside that shell-owned row: the L2 contract (skins)
 * resolves which row belongs to which plugin through it, since the shell
 * stamps no per-entry hook of its own (see contracts/semantic-attrs-v1.md).
 * @param props - the shell's icon share: square edge and selection state.
 * @returns the decorative remote-console glyph.
 */
export function RemotePanelIcon({ size }: { size: number; active: boolean }): ReactElement {
  return (
    <svg
      data-dsh-panel-entry={REMOTE_PANEL_ID}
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
      <rect x="1.5" y="2.75" width="9" height="8.5" rx="1.75" />
      <path d="M3.5 5.75h5" />
      <path d="M3.5 8.25h3" />
      <path d="M10.75 4.25a5.25 5.25 0 0 1 0 8.5" />
      <path d="M12.5 6.25a2.75 2.75 0 0 1 0 4.5" />
    </svg>
  )
}

/** The injected face the keyed main page receives. */
interface ShellFace {
  controller: RemoteShellController
}

/**
 * Register the remote shell's sidebar row and center-column page.
 *
 * Both seats are declared by shell plugins this package does not depend on at
 * runtime, so each registration is wrapped in `ctx.slots.inject`: the callback
 * runs only after the owning entry declares the seat, and a shell that never
 * declares it leaves the row simply absent instead of failing boot.
 * @param ctx - client root context (services: slots).
 * @param controller - the controller the page and the row drive.
 * @returns disposer releasing both registrations.
 */
export function registerRemotePanel(ctx: ClientContext, controller: RemoteShellController): () => void {
  const slots = ctx.slots as unknown as {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  const disposers: Array<() => void> = []

  try {
    disposers.push(slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist',
      id: REMOTE_PANEL_ID,
      order: PANEL_ORDER,
      // The shell resolves this through its slot label resolution on every
      // locale change, so the module-level translate reads the active language
      // at call time.
      label: () => tt('entry.label'),
    }, RemotePanelIcon)))
  } catch (error) {
    console.warn('[dsh-remote-panel] sidebar row registration failed:', error)
  }

  try {
    disposers.push(slots.inject('main', () => slots.register({
      name: 'main',
      key: REMOTE_PANEL_ID,
      inject: (): ShellFace => ({ controller }),
    }, RemoteShell)))
  } catch (error) {
    console.warn('[dsh-remote-panel] panel page registration failed:', error)
  }

  return () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
}
