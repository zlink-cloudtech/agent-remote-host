// @vitest-environment jsdom
/**
 * ClusterDialog behaviour: local validation (name, 1–8 paths), the exact
 * payload a create and an edit submit, and the inline rendering of a Host
 * error.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KubeApi, KubeApiError } from '../src/client/api.ts'
import { ClusterDialog } from '../src/client/panel/ClusterDialog.tsx'
import type { KubeClusterSummary } from '../src/protocol.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** One stored cluster summary. */
function cluster(extra: Partial<KubeClusterSummary> = {}): KubeClusterSummary {
  return {
    id: 'k-1',
    name: 'prod-shanghai',
    kubeconfigPaths: ['~/.kube/config', '~/.kube/configs'],
    description: '生产',
    createdAt: 1,
    updatedAt: 1,
    active: false,
    ...extra,
  }
}

interface Capabilities {
  createCluster: (payload: unknown) => Promise<KubeClusterSummary>
  updateCluster: (id: string, patch: unknown) => Promise<KubeClusterSummary>
}

/** A fake API client whose save paths can be overridden per test. */
function makeApi(overrides: Partial<Capabilities> = {}): KubeApi {
  const base: Capabilities = {
    createCluster: vi.fn(async (payload: unknown) => ({ ...cluster(), ...(payload as object) })),
    updateCluster: vi.fn(async () => cluster()),
  }
  return { ...base, ...overrides } as unknown as KubeApi
}

const mounted: Array<{ root: Root }> = []

afterEach(() => {
  for (const { root } of mounted.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
})

async function renderDialog(
  api: KubeApi,
  editing?: KubeClusterSummary,
): Promise<{ container: HTMLElement; onSaved: ReturnType<typeof vi.fn> }> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mounted.push({ root })
  const onSaved = vi.fn()
  await act(async () => {
    root.render(<ClusterDialog api={api} editing={editing ?? null} onClose={() => undefined} onSaved={onSaved} />)
  })
  return { container, onSaved }
}

/** Find a labelled form field by its visible label text. */
function fieldOf(container: HTMLElement, label: string): HTMLElement {
  const field = [...container.querySelectorAll('label')].find(element => element.textContent?.startsWith(label))
  if (field === undefined) throw new Error('field not found: ' + label)
  return field
}

/** Write a value into a controlled input or textarea the way a keystroke does. */
async function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const prototype = element instanceof window.HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const saveButtonOf = (container: HTMLElement): HTMLButtonElement =>
  [...container.querySelectorAll('button')].find(button => button.textContent === '保存') as HTMLButtonElement

const nameInputOf = (container: HTMLElement): HTMLInputElement =>
  fieldOf(container, '集群名称').querySelector('input') as HTMLInputElement

const pathsInputOf = (container: HTMLElement): HTMLTextAreaElement =>
  fieldOf(container, 'kubeconfig 路径').querySelector('textarea') as HTMLTextAreaElement

const descriptionInputOf = (container: HTMLElement): HTMLInputElement =>
  fieldOf(container, '备注').querySelector('input') as HTMLInputElement

describe('ClusterDialog validation', () => {
  it('requires a name and at least one path without calling the Host', async () => {
    const api = makeApi()
    const { container } = await renderDialog(api)

    await act(async () => { saveButtonOf(container).click() })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('请填写集群名称与至少一条 kubeconfig 路径。')
    expect(vi.mocked(api.createCluster)).not.toHaveBeenCalled()
  })

  it('rejects a name longer than 64 characters', async () => {
    const api = makeApi()
    const { container } = await renderDialog(api)

    await typeInto(nameInputOf(container), 'a'.repeat(65))
    await typeInto(pathsInputOf(container), '~/.kube/config')
    await act(async () => { saveButtonOf(container).click() })

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('集群名称不能超过 64 个字符。')
    expect(vi.mocked(api.createCluster)).not.toHaveBeenCalled()
  })

  it('rejects more than 8 kubeconfig paths', async () => {
    const api = makeApi()
    const { container } = await renderDialog(api)

    await typeInto(nameInputOf(container), 'many')
    await typeInto(pathsInputOf(container), Array.from({ length: 9 }, (_, index) => `~/.kube/c${index}`).join('\n'))
    await act(async () => { saveButtonOf(container).click() })

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('最多只能登记 8 条 kubeconfig 路径。')
    expect(vi.mocked(api.createCluster)).not.toHaveBeenCalled()
  })
})

describe('ClusterDialog submit', () => {
  it('creates a cluster with the trimmed name, path list and note', async () => {
    const api = makeApi()
    const { container, onSaved } = await renderDialog(api)

    await typeInto(nameInputOf(container), '  staging  ')
    await typeInto(pathsInputOf(container), '~/.kube/config\n\n  /etc/kubernetes/admin.conf  ')
    await typeInto(descriptionInputOf(container), ' 预发 ')
    await act(async () => { saveButtonOf(container).click() })

    expect(vi.mocked(api.createCluster)).toHaveBeenCalledWith({
      name: 'staging',
      kubeconfigPaths: ['~/.kube/config', '/etc/kubernetes/admin.conf'],
      description: '预发',
    })
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('updates the edited cluster by id and pre-fills its stored values', async () => {
    const api = makeApi()
    const stored = cluster()
    const { container } = await renderDialog(api, stored)

    expect(nameInputOf(container).value).toBe('prod-shanghai')
    expect(pathsInputOf(container).value).toBe('~/.kube/config\n~/.kube/configs')
    expect(container.textContent).toContain('编辑集群「prod-shanghai」')

    await typeInto(pathsInputOf(container), '~/.kube/config')
    await act(async () => { saveButtonOf(container).click() })

    expect(vi.mocked(api.updateCluster)).toHaveBeenCalledWith('k-1', {
      name: 'prod-shanghai',
      kubeconfigPaths: ['~/.kube/config'],
      description: '生产',
    })
  })

  it('shows a Host error inline and keeps the dialog open', async () => {
    const api = makeApi({
      createCluster: vi.fn(async () => { throw new KubeApiError('a cluster named "staging" already exists', 409, 'E_INVALID_NAME') }),
    })
    const { container, onSaved } = await renderDialog(api)

    await typeInto(nameInputOf(container), 'staging')
    await typeInto(pathsInputOf(container), '~/.kube/config')
    await act(async () => { saveButtonOf(container).click() })

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('a cluster named "staging" already exists')
    expect(onSaved).not.toHaveBeenCalled()
    expect(saveButtonOf(container).disabled).toBe(false)
  })
})
