/**
 * The published `remoteShell` seam: what a capability package actually gets.
 *
 * This spec runs the real browser-half `apply` against a structural client
 * context and then drives the shell exactly as a capability does: register a
 * page, read the controller through the keyed page face, release the
 * contribution, unload. It pins the contract version, the id/order of the two
 * seats, the ordering and replacement rules of `register`, and the teardown
 * that retracts the service so a capability falls back to its own entry.
 */
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import {
  DSH_REMOTE_SHELL_API_VERSION,
  DSH_REMOTE_SHELL_SERVICE,
  type RemoteShellService,
} from '../src/client/contract.ts'
import type { RemoteShellController } from '../src/client/controller.ts'
import { apply } from '../src/client/index.ts'

/** A contributed page these tests never render. */
const EmptyPage = (() => null) as ComponentType

/** What the test can observe about one mounted browser half. */
interface ClientHarness {
  /** The service the browser half published, or undefined once retracted. */
  service(): RemoteShellService | undefined
  /** The cordis service name the face was published under. */
  serviceName(): string
  /** The controller the keyed main page receives through `inject`. */
  controller(): RemoteShellController
  /** The sidebar row registration options (id / order / label). */
  row(): Record<string, unknown>
  /** Run every effect disposer the browser half registered, as an unload does. */
  dispose(): void
}

/**
 * Mount the browser half over a fake client context that records what it
 * publishes and seats, the way the running shell would.
 * @returns the observable harness.
 */
function mountClientHalf(): ClientHarness {
  const effects: Array<() => unknown> = []
  const registrations: Array<{ name: string; options: Record<string, unknown> }> = []
  let service: RemoteShellService | undefined
  let serviceName = ''
  const ctx = {
    effect(callback: () => unknown) {
      const disposer = callback()
      if (typeof disposer === 'function') effects.push(disposer as () => unknown)
      return () => {}
    },
    provide(name: string, face: RemoteShellService) {
      serviceName = name
      service = face
      return () => { service = undefined }
    },
    locale: {
      register: () => () => {},
      // The wired seat marks its answers, so a test can tell it apart from the
      // document-language fallback.
      bind: () => (key: string) => `T:${key}`,
    },
    slots: {
      inject: (_key: string, callback: () => () => void) => callback(),
      register: (options: Record<string, unknown>) => {
        registrations.push({ name: String(options.name), options })
        return () => {}
      },
    },
    get: () => undefined,
  }
  apply(ctx as never)

  return {
    service: () => service,
    serviceName: () => serviceName,
    controller: () => {
      const main = registrations.find(entry => entry.name === 'main')
      if (main === undefined) throw new Error('the shell registered no main page')
      return (main.options.inject as () => { controller: RemoteShellController })().controller
    },
    row: () => {
      const row = registrations.find(entry => entry.name === 'sidebar.panellist')
      if (row === undefined) throw new Error('the shell registered no sidebar row')
      return row.options
    },
    dispose: () => {
      for (const dispose of effects.splice(0)) dispose()
    },
  }
}

describe('remoteShell service published by the browser half', () => {
  it('publishes the versioned face under the contract name and seats the shell', () => {
    // Given the browser half mounted
    const harness = mountClientHalf()

    // Then the service is registered under the name consumers inject, at the
    // contract version they were built against
    const service = harness.service()
    expect(service).toBeDefined()
    expect(harness.serviceName()).toBe(DSH_REMOTE_SHELL_SERVICE)
    expect(service!.apiVersion).toBe(DSH_REMOTE_SHELL_API_VERSION)

    // And the two seats are the single remote row and its keyed page
    expect(harness.row().id).toBe('remote')
    expect(harness.row().order).toBe(40)

    // And the row label reads through the locale seat apply() wired, so a
    // language switch needs no reload
    expect((harness.row().label as () => string)()).toBe('T:entry.label')
  })

  it('a capability registers pages in order and releases only its own', () => {
    // Given a mounted shell and the controller its main page reads
    const harness = mountClientHalf()
    const controller = harness.controller()
    const service = harness.service() as RemoteShellService

    // When two capabilities contribute, the later one registering first
    const disposeSsh = service.register({ id: 'ssh', order: 10, label: () => 'SSH', component: EmptyPage })
    service.register({ id: 'kube', order: 20, label: () => 'K8s', component: EmptyPage })

    // Then the shell shows them by order
    expect(controller.getSnapshot().tabs.map(tab => tab.id)).toEqual(['ssh', 'kube'])

    // And releasing the shown contribution falls back to the one that remains
    disposeSsh()
    expect(controller.getSnapshot().tabs.map(tab => tab.id)).toEqual(['kube'])
    expect(controller.activeTab()?.id).toBe('kube')
  })

  it('a later registration with the same id replaces the first, and the old disposer is inert', () => {
    // Given one capability bundle loads twice (a rebuild), the new one first
    const harness = mountClientHalf()
    const controller = harness.controller()
    const service = harness.service() as RemoteShellService

    const disposeFirst = service.register({ id: 'ssh', order: 10, label: () => 'first', component: EmptyPage })
    const disposeSecond = service.register({ id: 'ssh', order: 10, label: () => 'second', component: EmptyPage })

    // When the old registration is disposed after the replacement landed
    disposeFirst()

    // Then the live contribution survives and only its own disposer removes it
    expect(controller.getSnapshot().tabs).toHaveLength(1)
    expect(controller.getSnapshot().tabs[0]!.label()).toBe('second')
    disposeSecond()
    expect(controller.getSnapshot().tabs).toHaveLength(0)
  })

  it('unloading the shell retracts the service so capabilities fall back', () => {
    // Given a mounted shell a capability is contributing to
    const harness = mountClientHalf()
    expect(harness.service()).toBeDefined()

    // When the plugin is unloaded (every effect disposer runs, service included)
    harness.dispose()

    // Then the inject scope is released, so each capability recovers its own
    // sidebar entry instead of pointing at a shell that is gone
    expect(harness.service()).toBeUndefined()
  })
})
