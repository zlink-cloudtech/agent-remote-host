// @vitest-environment jsdom
/**
 * ActivationDialog behaviour: the visible file/export summary, the immediate
 * effect hint, the hostEnv-off warning and the stale-file path.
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
    hostEnv: { enabled: true, applied: false },
    hook: {
      state: 'missing',
      path: '/home/u/.zshenv',
      target: '/home/u/.zshenv',
      shell: 'zsh',
      source: 'detected',
      exists: true,
      writable: true,
    },
    files: ['/home/u/.kube/config'],
    exportValue: '/home/u/.kube/config',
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
  onActivate?: () => Promise<void>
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
  it('shows the files and export value and activates immediately', async () => {
    const view = await renderDialog()
    expect(view.container.textContent).toContain('prod-shanghai')
    expect(view.container.textContent).toContain('/home/u/.kube/config')
    expect(view.container.textContent).toContain('立即生效')

    await click(buttonOf(view.container, '激活'))
    expect(view.onActivate).toHaveBeenCalledTimes(1)
    expect(view.onActivate).toHaveBeenCalledWith()
    expect(view.onClose).toHaveBeenCalled()
  })

  it('warns when the Host environment export is off', async () => {
    const view = await renderDialog({ status: status({ hostEnv: { enabled: false, applied: false } }) })
    expect(view.container.textContent).toContain('宿主环境导出已关闭')
  })

  it('reports a stale status and asks the parent to refresh', async () => {
    const view = await renderDialog({
      onActivate: async () => { throw new KubeApiError('changed', 409, 'E_STALE_FILE') },
    })
    await click(buttonOf(view.container, '激活'))
    expect(view.onStale).toHaveBeenCalled()
    expect(view.container.textContent).toContain('已被外部修改')
    expect(view.onClose).not.toHaveBeenCalled()
  })

  it('shows a rejected activation error inline', async () => {
    const view = await renderDialog({
      onActivate: async () => { throw new Error('state file write failed') },
    })
    await click(buttonOf(view.container, '激活'))
    expect(view.container.textContent).toContain('state file write failed')
    expect(view.onClose).not.toHaveBeenCalled()
  })
})
