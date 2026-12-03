// @vitest-environment jsdom
/**
 * The remote shell's registrations validated against the REAL slot core.
 *
 * Every other spec in this package drives the controller or the page directly,
 * so it checks the wiring but not the registry's own rules. This spec runs
 * `registerRemotePanel` against the genuine `SlotCore` the running shell
 * installs, so an option shape the registry rejects fails here instead of in
 * the GUI: one keyed `main` page under `remote` and one list row with id
 * `remote` at order 40, both released by the returned disposer.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { REMOTE_PANEL_ID, RemoteShellController } from '../src/client/controller.ts'
import { registerRemotePanel, RemotePanelIcon } from '../src/client/native-panel.tsx'

/**
 * A client context whose slots service is the real SlotCore. `inject` answers
 * immediately (the real one defers until ui-layout / ui-sidebar declare the
 * seats), which is the point: the core itself validates the option shapes.
 */
function realCoreContext() {
  const core = new SlotCore()
  const slots = {
    register: (options: never, component: never) => core.register(options, component as never),
    inject: (_key: string, callback: () => () => void) => callback(),
  }
  const ctx = {
    effect(callback: () => void | (() => void)) { callback() },
    get: () => undefined,
    on: () => () => {},
    slots,
  }
  return {
    ctx: ctx as never,
    core,
    declare: () => {
      core.register({
        name: 'root',
        children: {
          main: { kind: 'keyed', scope: 'root' },
          sidebar: { kind: 'single', scope: 'root' },
        },
      } as never, (() => null) as never)
      core.register({
        name: 'sidebar',
        children: {
          'sidebar.panellist': { kind: 'list', scope: 'root' },
        },
      } as never, (() => null) as never)
    },
  }
}

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

afterEach(() => { warn.mockClear() })

describe('remote shell registrations against the real slot core', () => {
  it('operator sees one remote row at order 40 and one keyed main page', () => {
    // Given the genuine slot registry the shell installs
    const { ctx, core, declare } = realCoreContext()
    declare()

    // When the shell registers its seats
    const dispose = registerRemotePanel(ctx, new RemoteShellController())

    // Then the registry holds exactly one keyed main entry and one list row
    const main = core.entries('main')
    const rows = core.entries('sidebar.panellist')
    expect(main).toHaveLength(1)
    expect(main[0]!.options.key).toBe('remote')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.options.id).toBe(REMOTE_PANEL_ID)
    expect(rows[0]!.options.order).toBe(40)

    dispose()
    // And disposal clears both, so a rebuilt bundle re-registers cleanly
    expect(core.entries('main')).toHaveLength(0)
    expect(core.entries('sidebar.panellist')).toHaveLength(0)
  })

  it('operator switching language sees the row label resolve through the registry', () => {
    // Given a registered shell whose row carries a function label
    const { ctx, core, declare } = realCoreContext()
    declare()
    const dispose = registerRemotePanel(ctx, new RemoteShellController())

    // When the shell resolves the row label
    const label = core.entries('sidebar.panellist')[0]!.options.label

    // Then it is a function, so the shell re-resolves it on every locale change
    // instead of freezing the mount-time copy
    expect(typeof label).toBe('function')
    const text = (label as () => string)()
    expect(text).not.toBe('entry.label')
    expect(text.length).toBeGreaterThan(0)

    dispose()
  })

  it('operator sees the row glyph carry the pinned panel-entry anchor', () => {
    // Given the row glyph the shell renders inside its own row box
    const markup = renderToStaticMarkup(RemotePanelIcon({ size: 16, active: false }))

    // Then the semantic anchor resolves the row without a hash-class selector
    expect(markup).toContain('data-dsh-panel-entry="remote"')
    expect(markup).toContain('aria-hidden="true"')
  })

  it('operator keeps the GUI booting when the seats cannot be registered', () => {
    // Given a shell composition where every registration throws
    const ctx = {
      slots: {
        inject: (_key: string, callback: () => () => void) => callback(),
        register: () => { throw new Error('seat unavailable') },
      },
    }

    // When the shell registers itself
    let dispose: () => void = () => {}
    expect(() => { dispose = registerRemotePanel(ctx as never, new RemoteShellController()) }).not.toThrow()

    // Then it degraded with a warning instead of failing plugin load, and the
    // disposer stays safe to call
    expect(warn).toHaveBeenCalled()
    expect(() => { dispose() }).not.toThrow()
  })
})
