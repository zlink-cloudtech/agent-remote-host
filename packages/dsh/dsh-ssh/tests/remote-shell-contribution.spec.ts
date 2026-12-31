// @vitest-environment jsdom
/**
 * The SSH panel's remote-shell contribution.
 *
 * `dsh-remote-panel` owns the single sidebar entry and the first-level tabs, so
 * the SSH page moves into it while the shell is loaded: the standalone row and
 * keyed main page are retired, the SSH tab is registered, and the standalone
 * entry comes back the moment the shell's inject scope is released. A fake
 * context stands in for cordis (the real one defers `ctx.inject` until the
 * service exists), so both sides of that lifecycle are driven directly.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SshApi } from '../src/client/api.ts'
import type { RemoteShellTab } from '../src/client/contract.ts'
import { apply } from '../src/client/index.ts'
import { registerSshContribution } from '../src/client/native-panel.tsx'
import { PanelController } from '../src/client/panel/controller.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** One slot registration the fake registry accepted. */
interface SlotRegistration {
  /** Slot the registration landed in. */
  name: string
  /** The raw options object the plugin passed. */
  options: Record<string, unknown>
  /** The component handed to the registry. */
  component: unknown
}

/** Options of {@link fakeGui}. */
interface FakeGuiOptions {
  /** Whether a remote shell is already serving when the plugin applies (default true). */
  shell?: boolean
  /** Make the shell reject the tab, to prove the fallback survives it. */
  rejectContribution?: boolean
  /** Contract version the fake shell speaks (default 1). */
  apiVersion?: number
  /** Release the inject scope on a microtask, the way a fiber settles asynchronously. */
  deferredCleanup?: boolean
}

/** The fake browser context and the registrations it currently holds. */
interface FakeGui {
  /** Client root context handed to the plugin. */
  ctx: never
  /** Sidebar rows currently registered. */
  rows: SlotRegistration[]
  /** Keyed `main` entries currently registered. */
  mains: SlotRegistration[]
  /** Tabs currently contributed to the remote shell. */
  tabs: RemoteShellTab[]
  /** Dependency arrays the plugin passed to `ctx.inject`. */
  injections: string[][]
  /** Release the remote shell, as unloading its plugin would. */
  releaseShell(): void
  /** Dispose every effect the plugin registered, as unloading it would. */
  teardown(): void
}

/**
 * Normalize a plugin body's return value to a cleanup callback.
 * @param value - what the inject callback returned.
 * @returns the cleanup, or undefined when the callback registered none.
 */
function cleanupOf(value: unknown): (() => void) | undefined {
  return typeof value === 'function' ? value as () => void : undefined
}

/**
 * Build a fake client context. Effects run immediately and keep their
 * disposers, slots register into plain buckets, and `ctx.inject` calls the
 * body at once (or never, when `shell` is false) and returns the disposer that
 * releases that scope.
 * @param options - shell presence and failure modes.
 * @returns the fake context and its registration buckets.
 */
function fakeGui(options: FakeGuiOptions = {}): FakeGui {
  const rows: SlotRegistration[] = []
  const mains: SlotRegistration[] = []
  const tabs: RemoteShellTab[] = []
  const injections: string[][] = []
  const effectDisposers: Array<() => void> = []
  let shellCleanup: (() => void) | undefined

  const register = (name: string, entryOptions: Record<string, unknown>, component: unknown): (() => void) => {
    const bucket = name === 'main' ? mains : rows
    const record: SlotRegistration = { name, options: entryOptions, component }
    bucket.push(record)
    return () => {
      const index = bucket.indexOf(record)
      if (index >= 0) bucket.splice(index, 1)
    }
  }

  const remoteShell = {
    apiVersion: options.apiVersion ?? 1,
    register(tab: RemoteShellTab): () => void {
      if (options.rejectContribution === true) throw new Error('shell rejected the SSH tab')
      tabs.push(tab)
      return () => {
        const index = tabs.indexOf(tab)
        if (index >= 0) tabs.splice(index, 1)
      }
    },
  }

  const ctx = {
    effect(callback: () => void | (() => void)) {
      const dispose = callback()
      if (typeof dispose === 'function') effectDisposers.push(dispose)
      return () => {}
    },
    get: () => undefined,
    slots: {
      inject: (_key: string, callback: () => () => void) => callback(),
      register(entryOptions: Record<string, unknown>, component: unknown) {
        return register(String(entryOptions.name), entryOptions, component)
      },
    },
    configForms: {
      describe: () => ({ subscribe: () => () => {}, getSnapshot: () => ({ view: undefined }) }),
      get: () => undefined,
    },
    locale: {
      register: () => () => {},
      bind: () => (key: string) => key,
    },
    inject(deps: string[], callback: (scope: unknown) => unknown) {
      injections.push(deps)
      if (options.shell === false) return () => {}
      shellCleanup = cleanupOf(callback({ remoteShell }))
      return () => {
        const cleanup = shellCleanup
        shellCleanup = undefined
        if (options.deferredCleanup === true) {
          queueMicrotask(() => { cleanup?.() })
          return
        }
        cleanup?.()
      }
    },
  }

  return {
    ctx: ctx as never,
    rows,
    mains,
    tabs,
    injections,
    releaseShell() {
      const cleanup = shellCleanup
      shellCleanup = undefined
      cleanup?.()
    },
    teardown() {
      for (const dispose of effectDisposers.splice(0)) dispose()
    },
  }
}

/** The face the registrations receive; no registration touches the API here. */
function fakeFace(): { controller: PanelController; api: SshApi } {
  return { controller: new PanelController(), api: {} as SshApi }
}

const roots: Root[] = []

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') })) })

afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SSH page contributed to the remote shell', () => {
  it('retires the standalone entry and registers the SSH tab', () => {
    const gui = fakeGui()

    const dispose = registerSshContribution(gui.ctx, fakeFace())

    // The inject asks for the shell service by name
    expect(gui.injections).toEqual([['remoteShell']])
    // The shell owns the only way in: no sidebar row, no main page of ours
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
    // And the page is contributed as the first tab of the shell
    expect(gui.tabs).toHaveLength(1)
    expect(gui.tabs[0]!.id).toBe('ssh')
    expect(gui.tabs[0]!.order).toBe(10)
    expect(typeof gui.tabs[0]!.label).toBe('function')
    expect(typeof gui.tabs[0]!.component).toBe('function')

    dispose()
  })

  it('restores the standalone entry when the shell goes away', () => {
    const gui = fakeGui()
    const dispose = registerSshContribution(gui.ctx, fakeFace())

    gui.releaseShell()

    // Without the shell the package registers its own panel again
    expect(gui.tabs).toHaveLength(0)
    expect(gui.rows).toHaveLength(1)
    expect(gui.rows[0]!.options.id).toBe('ssh')
    expect(gui.rows[0]!.options.order).toBe(40)
    expect(gui.mains).toHaveLength(1)
    expect(gui.mains[0]!.options.key).toBe('ssh')

    dispose()
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
  })

  it('keeps the standalone entry on an install without the shell', () => {
    const gui = fakeGui({ shell: false })

    const dispose = registerSshContribution(gui.ctx, fakeFace())

    expect(gui.tabs).toHaveLength(0)
    expect(gui.rows).toHaveLength(1)
    expect(gui.mains).toHaveLength(1)

    dispose()
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
  })

  it('keeps the standalone entry and only warns when the shell rejects the tab', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gui = fakeGui({ rejectContribution: true })

    expect(() => { registerSshContribution(gui.ctx, fakeFace()) }).not.toThrow()

    expect(gui.tabs).toHaveLength(0)
    expect(gui.rows).toHaveLength(1)
    expect(gui.mains).toHaveLength(1)
    expect(warn).toHaveBeenCalled()
  })

  it('keeps the standalone entry when the shell speaks another contract version', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gui = fakeGui({ apiVersion: 2 })

    const dispose = registerSshContribution(gui.ctx, fakeFace())

    expect(gui.tabs).toHaveLength(0)
    expect(gui.rows).toHaveLength(1)
    expect(warn).toHaveBeenCalled()
    dispose()
  })

  it('does not resurrect the standalone entry when the plugin unloads mid-teardown', async () => {
    const gui = fakeGui({ deferredCleanup: true })
    const dispose = registerSshContribution(gui.ctx, fakeFace())

    dispose()
    // The inject scope's cleanup lands on a microtask, after the caller
    // already disposed this registration
    await Promise.resolve()

    // A plugin that is gone must not leave its fallback entry behind
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
    expect(gui.tabs).toHaveLength(0)
  })

  it('renders the contributed page embedded: no panel header, tab bar kept', async () => {
    const api = { listHosts: vi.fn(async () => []), listKeys: vi.fn(async () => []) } as unknown as SshApi
    const gui = fakeGui()
    const dispose = registerSshContribution(gui.ctx, { controller: new PanelController(), api })
    const Tab = gui.tabs[0]!.component
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => { root.render(createElement(Tab)) })

    // The shell draws the chrome, so the page keeps only the tab bar
    expect(container.querySelector('[data-dsh-plugin="ssh"]')).not.toBeNull()
    expect(container.querySelector('[data-dsh-ssh-view=""]')).not.toBeNull()
    expect(container.querySelector('[data-dsh-part="tab-bar"]')).not.toBeNull()
    expect(container.querySelector('[data-dsh-center-view-back=""]')).toBeNull()

    dispose()
  })
})

describe('client entry wired through the contribution', () => {
  it('lets the shell take the page over at boot and restores it on unload', () => {
    const gui = fakeGui()

    apply(gui.ctx)

    // A single way in: the shell's tab, no row or main page of our own
    expect(gui.tabs.map(tab => tab.id)).toEqual(['ssh'])
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)

    gui.releaseShell()
    expect(gui.rows).toHaveLength(1)
    expect(gui.mains).toHaveLength(1)

    // Unloading the plugin leaves nothing registered
    gui.teardown()
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
    expect(gui.tabs).toHaveLength(0)
  })

  it('leaves the standalone entry in place on an install without the shell', () => {
    const gui = fakeGui({ shell: false })

    apply(gui.ctx)

    expect(gui.tabs).toHaveLength(0)
    expect(gui.rows).toHaveLength(1)
    expect(gui.mains).toHaveLength(1)

    gui.teardown()
    expect(gui.rows).toHaveLength(0)
    expect(gui.mains).toHaveLength(0)
  })
})
