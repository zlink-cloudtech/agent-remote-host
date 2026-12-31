/**
 * Remote shell controller: the pure state transitions behind the shell UI.
 *
 * The layout mounts the shell's page only while the remote panel is selected,
 * so everything the shell must remember across mounts lives here: the active
 * first-level kind, the contributed tab set and whether the panel is open. The
 * tests drive the controller directly (no React, no DOM), including the layout
 * navigation face it calls, so a regression in ordering, replacement or panel
 * selection fails here instead of in the GUI.
 */
import type { ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { REMOTE_PANEL_ID, RemoteShellController } from '../src/client/controller.ts'
import type { RemoteShellTab } from '../src/client/contract.ts'

/** A contribution whose page renders nothing; these tests never render it. */
const EmptyPage = (() => null) as ComponentType

/**
 * One contributed tab.
 * @param id - tab id (also the kind).
 * @param order - display order.
 * @param label - optional override, to prove a replacement took hold.
 * @returns the contribution.
 */
function tab(id: string, order: number, label?: string): RemoteShellTab {
  return { id, order, label: () => label ?? id.toUpperCase(), component: EmptyPage }
}

describe('RemoteShellController', () => {
  it('orders contributions by their order field, keeping registration order on ties', () => {
    // Given contributions registered out of order, two of them tied
    const controller = new RemoteShellController()

    // When the tab set is installed
    controller.setTabs([tab('kube', 20), tab('ssh', 10), tab('tie-a', 15), tab('tie-b', 15)])

    // Then the snapshot lists them by order, ties in registration order
    expect(controller.getSnapshot().tabs.map(item => item.id)).toEqual(['ssh', 'tie-a', 'tie-b', 'kube'])
  })

  it('a second registration with the same id replaces the first instead of duplicating it', () => {
    // Given a registered SSH contribution
    const controller = new RemoteShellController()
    controller.addTab(tab('ssh', 10, 'SSH'))

    // When the same kind contributes again (a reloaded capability bundle)
    controller.addTab(tab('ssh', 10, 'SSH (new)'))

    // Then the set still holds one tab, and it is the newer contribution
    const tabs = controller.getSnapshot().tabs
    expect(tabs).toHaveLength(1)
    expect(tabs[0]!.label()).toBe('SSH (new)')
  })

  it('switching kind survives closing and reopening the panel and a tab-set replacement', () => {
    // Given the shell open on the Kubernetes tab
    const controller = new RemoteShellController()
    controller.setTabs([tab('ssh', 10), tab('kube', 20)])
    controller.open()
    controller.setActiveKind('kube')

    // When the user returns to the conversation and comes back later
    controller.close()
    expect(controller.getSnapshot().activeKind).toBe('kube')
    controller.open()

    // Then the same tab is shown, and a re-registration does not move it
    expect(controller.getSnapshot().activeKind).toBe('kube')
    controller.setTabs([tab('ssh', 10), tab('kube', 20)])
    expect(controller.getSnapshot().activeKind).toBe('kube')
    expect(controller.activeTab()?.id).toBe('kube')
  })

  it('open, close and toggle ask the layout to select or release the panel', () => {
    // Given a controller wired to the layout navigation face
    const select = vi.fn()
    const controller = new RemoteShellController({ panel: { select } })

    // When the panel is opened, an already-open open is a no-op, and toggled
    controller.open()
    expect(select).toHaveBeenLastCalledWith(REMOTE_PANEL_ID)
    expect(controller.getSnapshot().panelOpen).toBe(true)
    expect(select).toHaveBeenCalledTimes(1)
    controller.open()
    expect(select).toHaveBeenCalledTimes(1)
    controller.toggle()
    expect(select).toHaveBeenLastCalledWith(null)
    expect(controller.getSnapshot().panelOpen).toBe(false)
    controller.toggle()
    expect(select).toHaveBeenLastCalledWith(REMOTE_PANEL_ID)
  })

  it('reflects a selection made outside the shell without asking the layout again', () => {
    // Given a controller that did not open the panel itself
    const select = vi.fn()
    const controller = new RemoteShellController({ panel: { select } })

    // When the layout reports the remote panel as selected
    controller.syncPanelSelection(REMOTE_PANEL_ID)

    // Then the state follows, and the shell did not re-request the selection
    expect(controller.getSnapshot().panelOpen).toBe(true)
    expect(select).not.toHaveBeenCalled()
    controller.syncPanelSelection(null)
    expect(controller.getSnapshot().panelOpen).toBe(false)
  })

  it('releasing the shown contribution falls back to the first tab that remains', () => {
    // Given the shell showing the second of two tabs
    const controller = new RemoteShellController()
    controller.setTabs([tab('ssh', 10), tab('kube', 20)])
    controller.setActiveKind('kube')

    // When that capability is unloaded
    controller.removeTab('kube')

    // Then the first available tab takes over, and the empty state follows when
    // nothing is left
    expect(controller.getSnapshot().activeKind).toBe('ssh')
    expect(controller.activeTab()?.id).toBe('ssh')
    controller.removeTab('ssh')
    expect(controller.getSnapshot().tabs).toHaveLength(0)
    expect(controller.activeTab()).toBeUndefined()
  })

  it('a stale disposer cannot remove the contribution that replaced it', () => {
    // Given two registrations of the same kind, the second replacing the first
    const controller = new RemoteShellController()
    const first = tab('ssh', 10, 'first')
    const second = tab('ssh', 10, 'second')
    controller.addTab(first)
    controller.addTab(second)

    // When the first registration is disposed after the replacement landed
    controller.removeTab('ssh', first)

    // Then the live contribution survives; its own disposer still removes it
    expect(controller.getSnapshot().tabs).toHaveLength(1)
    expect(controller.getSnapshot().tabs[0]!.label()).toBe('second')
    controller.removeTab('ssh', second)
    expect(controller.getSnapshot().tabs).toHaveLength(0)
  })

  it('serves one cached snapshot and notifies subscribers once per change', () => {
    // Given one subscriber on the controller
    const controller = new RemoteShellController()
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)
    const before = controller.getSnapshot()

    // When the tab set changes
    controller.setTabs([tab('ssh', 10)])

    // Then the snapshot is replaced once and listeners were told once
    expect(listener).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).not.toBe(before)
    expect(controller.getSnapshot()).toBe(controller.getSnapshot())

    // And an unsubscribed listener hears nothing
    unsubscribe()
    controller.setActiveKind('kube')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
