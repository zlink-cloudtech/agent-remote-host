// @vitest-environment jsdom
/**
 * ActivationDialog behaviour: the visible file/profile summary, the two
 * effectors, the disabled shell button when the profile is not writable, and
 * the stale-file path.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KubeApiError } from '../src/client/api.ts'
import { ActivationDialog } from '../src/client/panel/ActivationDialog.tsx'
import type { KubeActivationStatus, KubeClusterSummary } from '../src/protocol.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const CLUSTER: KubeClusterSummary = {
  id: 'k-1',
  name: 'prod-shanghai',
  kubeconfigPaths: ['~/.kube/config'],
  createdAt: 1,
  updatedAt: 1,
  active: true,
  status: { kind: 'ok' },
}

function status(extra: Partial<KubeActivationStatus> = {}): KubeActivationStatus {
  return {
    active: false,
    effective: false,
    supported: true,
    profile: {
      path: '/home/u/.zshrc',
      target: '/home/u/.zshrc',
      shell: 'zsh',
      source: 'configured',
      exists: true,
      readable: true,
      writable: true,
      snapshot: { path: '/home/u/.zshrc', mtimeMs: 1, size: 10, sha256: 'a'.repeat(64) },
    },
    files: ['/home/u/.kube/config'],
    exportValue: '/home/u/.kube/config',
    exportLine: "export KUBECONFIG='/home/u/.kube/config'",
    existingKubeconfigLine: 4,
    ...extra,
  }
}

const mounted: Array<{ root: Root }> = []
afterEach(() => {
  for (const { root } of mounted.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function renderDialog(overrides: {
  status?: KubeActivationStatus
  onActivate?: (effector: 'shell-profile' | 'manual') => Promise<void>
} = {}): Promise<{ container: HTMLElement; onActivate: ReturnType<typeof vi.fn>; onClose: ReturnType<typeof vi.fn>; onStale: ReturnType<typeof vi.fn> }> {
  const onActivate = vi.fn(overrides.onActivate ?? (async () => undefined))
  const onClose = vi.fn()
  const onStale = vi.fn()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mounted.push({ root })
  await act(async () => {
    root.render(
      <ActivationDialog
        cluster={CLUSTER}
        status={overrides.status ?? status()}
        busy={false}
        onActivate={onActivate}
        onStale={onStale}
        onClose={onClose}
      />,
    )
  })
  return { container, onActivate, onClose, onStale }
}

function buttonOf(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === text) as HTMLButtonElement | undefined
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('element not found')
  await act(async () => { element.click() })
}

describe('ActivationDialog', () => {
  it('shows the files, profile and export line, and activates in the profile', async () => {
    const view = await renderDialog()
    expect(view.container.textContent).toContain('prod-shanghai')
    expect(view.container.textContent).toContain('/home/u/.zshrc')
    expect(view.container.textContent).toContain('/home/u/.kube/config')
    expect(view.container.textContent).toContain("export KUBECONFIG='/home/u/.kube/config'")
    expect(view.container.textContent).toContain('第 4 行已有 KUBECONFIG')

    await click(buttonOf(view.container, '激活并写入终端配置'))
    expect(view.onActivate).toHaveBeenCalledWith('shell-profile')
    expect(view.onClose).toHaveBeenCalled()
  })

  it('offers manual activation', async () => {
    const view = await renderDialog()
    await click(buttonOf(view.container, '仅标记为激活（我自行设置 KUBECONFIG）'))
    expect(view.onActivate).toHaveBeenCalledWith('manual')
  })

  it('disables the profile action when the profile is not writable', async () => {
    const view = await renderDialog({
      status: status({
        supported: true,
        profile: {
          path: '/home/u/.zshrc',
          target: '/home/u/.zshrc',
          shell: 'zsh',
          source: 'configured',
          exists: true,
          readable: true,
          writable: false,
          snapshot: { path: '/home/u/.zshrc', mtimeMs: 1, size: 10, sha256: 'a'.repeat(64) },
        },
      }),
    })
    expect(buttonOf(view.container, '激活并写入终端配置')?.disabled).toBe(true)
    expect(buttonOf(view.container, '仅标记为激活（我自行设置 KUBECONFIG）')?.disabled).toBe(false)
  })

  it('reports a stale profile and asks the parent to refresh', async () => {
    const view = await renderDialog({
      onActivate: async () => { throw new KubeApiError('changed', 409, 'E_STALE_FILE') },
    })
    await click(buttonOf(view.container, '激活并写入终端配置'))
    expect(view.onStale).toHaveBeenCalled()
    expect(view.container.textContent).toContain('已被外部修改')
    expect(view.onClose).not.toHaveBeenCalled()
  })
})
