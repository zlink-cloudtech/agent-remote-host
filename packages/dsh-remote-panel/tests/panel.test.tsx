// @vitest-environment jsdom
/**
 * The remote shell page: the header, the first-level kind bar, the contributed
 * page of the active kind and the empty state.
 *
 * The page is deliberately thin, and so is this spec: it observes the DOM a
 * skin or a test can anchor on (`data-dsh-remote-view`, `data-dsh-plugin`,
 * `data-dsh-center-view-back`, `data-dsh-part="kind-tab-bar"`) and the one
 * behaviour that depends on state outside the component — the active kind
 * surviving an unmount, because the layout unmounts the page on every panel
 * switch.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { RemoteShellController } from '../src/client/controller.ts'
import type { RemoteShellTab } from '../src/client/contract.ts'
import { tt } from '../src/client/locales.ts'
import { RemoteShell } from '../src/client/RemoteShell.tsx'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** The page the SSH capability contributes. */
function SshPage() {
  return <div data-page="ssh">ssh page</div>
}

/** The page the Kubernetes capability contributes. */
function KubePage() {
  return <div data-page="kube">kube page</div>
}

/** Both fake contributions, in the order the shell should show them. */
function contributions(): RemoteShellTab[] {
  return [
    { id: 'ssh', order: 10, label: () => 'SSH', component: SshPage },
    { id: 'kube', order: 20, label: () => 'K8s', component: KubePage },
  ]
}

/** Mount the page into a fresh container and remember the root for cleanup. */
function mount(controller: RemoteShellController) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const unmount = (): void => {
    const index = roots.indexOf(root)
    if (index >= 0) roots.splice(index, 1)
    act(() => { root.unmount() })
    container.remove()
  }
  const render = (): Promise<void> => act(async () => {
    root.render(<RemoteShell controller={controller} />)
  })
  return { container, render, unmount }
}

/** The tab buttons, in bar order. */
function tabButtons(container: HTMLElement): HTMLButtonElement[] {
  return [...container.querySelectorAll('[role="tab"]')] as HTMLButtonElement[]
}

describe('RemoteShell page', () => {
  it('operator sees the header, the kind bar and the first contributed page', async () => {
    // Given a shell with both capabilities contributing
    const controller = new RemoteShellController()
    controller.setTabs(contributions())

    // When the page mounts
    const { container, render } = mount(controller)
    await render()

    // Then it carries the shell anchors a skin targets
    expect(container.querySelector('[data-dsh-remote-view=""]')).not.toBeNull()
    expect(container.querySelector('[data-dsh-plugin="remote"]')).not.toBeNull()
    const back = container.querySelector('[data-dsh-center-view-back=""]')
    expect(back).not.toBeNull()
    expect(back!.tagName).toBe('BUTTON')
    expect(back!.getAttribute('aria-label')).toBe(tt('panel.backToConversation'))

    // And the first-level bar is its own part, one tab per contribution
    const bar = container.querySelector('[role="tablist"]')
    expect(bar).not.toBeNull()
    expect(bar!.getAttribute('data-dsh-part')).toBe('kind-tab-bar')
    expect(tabButtons(container).map(button => button.textContent)).toEqual(['SSH', 'K8s'])
    for (const button of tabButtons(container)) expect(button.getAttribute('data-dsh-part')).toBe('tab')
    expect(tabButtons(container)[0]!.getAttribute('data-active')).toBe('')

    // And the first tab is the one shown
    expect(container.querySelector('[data-page="ssh"]')).not.toBeNull()
    expect(container.querySelector('[data-page="kube"]')).toBeNull()
  })

  it('clicking the second first-level tab switches the page and remembers the kind', async () => {
    // Given the shell showing the first tab
    const controller = new RemoteShellController()
    controller.setTabs(contributions())
    const { container, render } = mount(controller)
    await render()

    // When the user picks the Kubernetes tab
    await act(async () => { tabButtons(container)[1]!.click() })

    // Then the controller holds that kind, the bar marks it and its page renders
    expect(controller.getSnapshot().activeKind).toBe('kube')
    expect(tabButtons(container)[1]!.getAttribute('aria-selected')).toBe('true')
    expect(tabButtons(container)[1]!.getAttribute('data-active')).toBe('')
    expect(container.querySelector('[data-page="kube"]')).not.toBeNull()
    expect(container.querySelector('[data-page="ssh"]')).toBeNull()
  })

  it('operator sees the empty state while no capability contributes a page', async () => {
    // Given a shell with nothing registered (neither capability installed)
    const controller = new RemoteShellController()

    // When the page mounts
    const { container, render } = mount(controller)
    await render()

    // Then it shows the guidance instead of an empty frame, and no tab bar entry
    const empty = container.querySelector('[data-dsh-remote-empty=""]')
    expect(empty).not.toBeNull()
    expect(empty!.textContent).toContain(tt('empty.title'))
    expect(empty!.textContent).toContain(tt('empty.hint'))
    expect(tabButtons(container)).toHaveLength(0)
  })

  it('the active kind survives an unmount and remount, because the layout unmounts the page', async () => {
    // Given the shell mounted and the user on the Kubernetes tab
    const controller = new RemoteShellController()
    controller.setTabs(contributions())
    const first = mount(controller)
    await first.render()
    await act(async () => { tabButtons(first.container)[1]!.click() })
    expect(controller.getSnapshot().activeKind).toBe('kube')

    // When the layout switches to another panel and later back
    first.unmount()
    const second = mount(controller)
    await second.render()

    // Then the shell comes back on the same tab instead of resetting to the first
    expect(tabButtons(second.container)[1]!.getAttribute('aria-selected')).toBe('true')
    expect(second.container.querySelector('[data-page="kube"]')).not.toBeNull()
  })

  it('falls back to the first contribution when the remembered kind has no page', async () => {
    // Given a shell remembering Kubernetes while only SSH contributes (the
    // Kubernetes plugin was uninstalled or has not loaded yet)
    const controller = new RemoteShellController()
    controller.setActiveKind('kube')
    controller.setTabs([{ id: 'ssh', order: 10, label: () => 'SSH', component: SshPage }])

    // When the page mounts
    const { container, render } = mount(controller)
    await render()

    // Then the available page is shown, marked active, and nothing throws
    expect(container.querySelector('[data-page="ssh"]')).not.toBeNull()
    expect(tabButtons(container)[0]!.getAttribute('data-active')).toBe('')
  })

  it('names a tab from the shell dictionary when the contributed label throws', async () => {
    // Given a contribution whose label function fails (foreign code in render)
    const controller = new RemoteShellController()
    controller.setTabs([{
      id: 'kube',
      order: 10,
      label: () => { throw new Error('label exploded') },
      component: KubePage,
    }])

    // When the bar renders
    const { container, render } = mount(controller)
    await render()

    // Then the tab still has a name from the shell dictionary, not a blank or a crash
    expect(tabButtons(container)).toHaveLength(1)
    expect(tabButtons(container)[0]!.textContent).toBe(tt('kind.kube'))
  })
})
