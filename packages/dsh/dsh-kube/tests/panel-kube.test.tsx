// @vitest-environment jsdom
/**
 * KubePanel behaviour: the cluster column, the context table with its current
 * marker, switching clusters (including the stale-response guard), the apply
 * confirmation and its 409 path, undo, the kubectl-missing banner and the
 * empty state.
 *
 * The API client is faked: the panel's job is to reflect what the Host reports
 * and to send the exact requests the route family expects (id plus the read
 * snapshot), never to touch a kubeconfig itself.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KubeApi, KubeApiError } from '../src/client/api.ts'
import { KubePanelController } from '../src/client/panel/controller.ts'
import { KubePanel } from '../src/client/panel/KubePanel.tsx'
import type { KubeActivationStatus, KubeBackupInfo, KubeClusterSummary, KubeContextsResult, KubeSnapshot } from '../src/protocol.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SNAPSHOT: KubeSnapshot = {
  writeTarget: '/home/u/.kube/config',
  files: [{ path: '/home/u/.kube/config', mtimeMs: 1, size: 42, sha256: 'a'.repeat(64) }],
}

/** One cluster summary with the fields the panel renders. */
function cluster(id: string, name: string, extra: Partial<KubeClusterSummary> = {}): KubeClusterSummary {
  return {
    id,
    name,
    kubeconfigPaths: ['~/.kube/config'],
    createdAt: 1,
    updatedAt: 1,
    status: { kind: 'ok' },
    active: false,
    ...extra,
  }
}

const PROD = cluster('k-1', 'prod-shanghai', { currentContext: 'prod-sh', contextCount: 2, writeTarget: SNAPSHOT.writeTarget, active: true })
const STAGING = cluster('k-2', 'staging', { currentContext: 'stage', contextCount: 1 })

const BACKUPS: KubeBackupInfo[] = [
  { id: '20261203-101010-abcdef12.yaml', at: 1764800000000, currentContext: 'prod-old', bytes: 40 },
]

/** The merged view of the prod cluster. */
function prodView(): KubeContextsResult {
  return {
    cluster: PROD,
    active: true,
    current: 'prod-sh',
    contexts: [
      { name: 'prod-sh', cluster: 'sh-prod', user: 'admin', namespace: 'default' },
      { name: 'prod-bj', cluster: 'bj-prod', user: 'admin' },
    ],
    writeTarget: SNAPSHOT.writeTarget,
    snapshot: SNAPSHOT,
    warnings: [],
  }
}

/** The merged view of the staging cluster. */
function stagingView(): KubeContextsResult {
  return {
    cluster: STAGING,
    active: false,
    current: 'stage',
    contexts: [{ name: 'stage', cluster: 'sh-stage', user: 'deploy', namespace: 'apps' }],
    writeTarget: '/home/u/.kube/staging.yaml',
    snapshot: { writeTarget: '/home/u/.kube/staging.yaml', files: [] },
    warnings: [],
  }
}

interface Capabilities {
  listClusters: () => Promise<KubeClusterSummary[]>
  readContexts: (id: string) => Promise<KubeContextsResult>
  listBackups: (id: string) => Promise<KubeBackupInfo[]>
  useContext: (request: unknown) => Promise<unknown>
  restore: (request: unknown) => Promise<unknown>
  deleteCluster: (id: string) => Promise<void>
  activationStatus: (id?: string) => Promise<KubeActivationStatus>
  activate: (request: unknown) => Promise<KubeActivationStatus>
  deactivate: (request: unknown) => Promise<KubeActivationStatus>
  installHook: (request: unknown) => Promise<KubeActivationStatus>
  uninstallHook: (request: unknown) => Promise<KubeActivationStatus>
}

/** The activation status the fake Host reports for one cluster. */
function effectiveStatus(id = 'k-1'): KubeActivationStatus {
  const active = id === 'k-1'
  return {
    active,
    effective: active,
    ...(active ? { clusterId: 'k-1', clusterName: 'prod-shanghai', effector: 'manual' } : {}),
    files: [SNAPSHOT.writeTarget],
    exportValue: SNAPSHOT.writeTarget,
    hostEnv: { enabled: true, applied: active },
    hook: {
      state: 'installed',
      path: '/home/u/.zshenv',
      target: '/home/u/.zshenv',
      shell: 'zsh',
      source: 'detected',
      exists: true,
      writable: true,
      snapshot: { path: '/home/u/.zshenv', mtimeMs: 1, size: 10, sha256: 'b'.repeat(64) },
      preview: '# >>> dsh-kube hook (v1) >>>\n# <<< dsh-kube hook (v1) <<<\n',
    },
  }
}

/** A fake API client whose every method can be overridden per test. */
function makeApi(overrides: Partial<Capabilities> = {}): KubeApi {
  const base: Capabilities = {
    listClusters: vi.fn(async () => [PROD, STAGING]),
    readContexts: vi.fn(async (id: string) => (id === 'k-1' ? prodView() : stagingView())),
    listBackups: vi.fn(async (id: string) => (id === 'k-1' ? BACKUPS : [])),
    useContext: vi.fn(async (request: unknown) => ({
      previous: 'prod-sh',
      current: (request as { context: string }).context,
      backupId: 'b2',
    })),
    restore: vi.fn(async () => ({ current: 'prod-old' })),
    deleteCluster: vi.fn(async () => undefined),
    activationStatus: vi.fn(async (id?: string) => effectiveStatus(id ?? 'k-1')),
    activate: vi.fn(async (request: unknown) => effectiveStatus((request as { id: string }).id)),
    deactivate: vi.fn(async () => ({ ...effectiveStatus('k-1'), active: false, effective: false })),
    installHook: vi.fn(async () => effectiveStatus('k-1')),
    uninstallHook: vi.fn(async () => ({ ...effectiveStatus('k-1'), hook: { ...effectiveStatus('k-1').hook, state: 'missing' as const } })),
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

/** Let the mount effects, their requests and the resulting re-renders settle. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 12; step += 1) await Promise.resolve()
  })
}

async function renderPanel(api: KubeApi): Promise<HTMLElement> {
  const controller = new KubePanelController()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mounted.push({ root })
  await act(async () => { root.render(<KubePanel controller={controller} api={api} />) })
  await flush()
  return container
}

/** The button whose whole label is `text`. */
function buttonOf(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === text) as HTMLButtonElement | undefined
}

/** The context row rendered for one context name. */
function rowOf(container: HTMLElement, name: string): HTMLTableRowElement {
  const row = [...container.querySelectorAll('tbody tr')].find(item => item.getAttribute('data-context') === name)
  if (row === undefined || row === null) throw new Error('context row not found: ' + name)
  return row as HTMLTableRowElement
}

/** Every context row name, in render order. */
function rowNames(container: HTMLElement): string[] {
  return [...container.querySelectorAll('tbody tr[data-context]')].map(row => row.getAttribute('data-context') ?? '')
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('element not found')
  await act(async () => { element.click() })
}

describe('KubePanel list and table', () => {
  it('renders the cluster column and the context table of the selected cluster', async () => {
    const api = makeApi()
    const container = await renderPanel(api)

    // Left column: both clusters, the active one marked.
    const items = [...container.querySelectorAll('[data-cluster]')]
    expect(items.map(item => item.getAttribute('data-cluster'))).toEqual(['k-1', 'k-2'])
    expect(items[0]?.getAttribute('data-active')).toBe('')
    expect(container.textContent).toContain('prod-shanghai')
    expect(container.textContent).toContain('2 个 context')
    // The dot is activation state, not kubeconfig read health.
    const dots = [...container.querySelectorAll('[data-cluster] [data-status]')]
    expect(dots.map(dot => dot.getAttribute('data-status'))).toEqual(['ok', 'inactive'])

    // Right pane: the write target, the current-context badge and every row.
    expect(container.textContent).toContain('/home/u/.kube/config')
    expect(container.querySelector('[data-current-context]')?.textContent).toBe('prod-sh')
    expect(rowNames(container)).toEqual(['prod-sh', 'prod-bj'])
    expect(container.textContent).toContain('sh-prod')
    expect(container.textContent).toContain('default')
  })

  it('lists kubeconfig files with a status column', async () => {
    const api = makeApi({
      readContexts: vi.fn(async () => {
        const view = prodView()
        view.warnings = [{ code: 'missing-path', message: 'kubeconfig path does not exist: /home/u/missing.yaml', path: '/home/u/missing.yaml' }]
        view.snapshot = {
          ...view.snapshot,
          files: [
            ...view.snapshot.files,
            { path: '/home/u/extra.yaml', mtimeMs: 1, size: 7, sha256: 'c'.repeat(64) },
          ],
        }
        return view
      }),
    })
    const container = await renderPanel(api)

    const files = [...container.querySelectorAll('[data-file]')].map(row => [
      row.getAttribute('data-file'),
      row.getAttribute('data-file-status'),
    ])
    expect(files).toEqual([
      ['/home/u/.kube/config', 'ok'],
      ['/home/u/extra.yaml', 'ok'],
      ['/home/u/missing.yaml', 'missing'],
    ])
    expect(container.textContent).toContain('生效文件')
    expect(container.textContent).toContain('缺失')
  })

  it('marks the current context row and pre-selects it, so apply starts disabled', async () => {
    const api = makeApi()
    const container = await renderPanel(api)

    const currentRow = rowOf(container, 'prod-sh')
    expect(currentRow.textContent).toContain('当前')
    expect(currentRow.getAttribute('data-selected')).toBe('')
    expect((currentRow.querySelector('input[type="radio"]') as HTMLInputElement).checked).toBe(true)

    const apply = buttonOf(container, '应用到选中 context')
    expect(apply?.disabled).toBe(true)
  })

  it('selecting another row enables apply', async () => {
    const api = makeApi()
    const container = await renderPanel(api)

    await click(rowOf(container, 'prod-bj'))
    expect(rowOf(container, 'prod-bj').getAttribute('data-selected')).toBe('')
    expect(buttonOf(container, '应用到选中 context')?.disabled).toBe(false)
  })

  it('switching cluster reads the new cluster and drops the previous rows', async () => {
    const api = makeApi()
    const container = await renderPanel(api)
    expect(rowNames(container)).toEqual(['prod-sh', 'prod-bj'])

    await click(container.querySelector('[data-cluster="k-2"]') as HTMLElement)
    await flush()

    expect(vi.mocked(api.readContexts)).toHaveBeenLastCalledWith('k-2')
    expect(rowNames(container)).toEqual(['stage'])
    expect(container.textContent).toContain('sh-stage')
  })

  it('shows an inactive cluster without a current and disables apply', async () => {
    const api = makeApi({
      listClusters: vi.fn(async () => [{ ...PROD, active: false }, STAGING]),
      activationStatus: vi.fn(async () => ({ ...effectiveStatus('k-1'), active: false, effective: false })),
    })
    const container = await renderPanel(api)

    expect(container.textContent).toContain('未激活')
    expect(container.querySelector('[data-current-context]')).toBeNull()
    expect(buttonOf(container, '应用到选中 context')?.disabled).toBe(true)
    await click(buttonOf(container, '激活到终端'))
    expect(container.textContent).toContain('激活「prod-shanghai」到终端')
  })

  it('shows activation drift and offers reactivation', async () => {
    const api = makeApi({
      activationStatus: vi.fn(async () => ({ ...effectiveStatus('k-1'), effective: false, drift: 'files-changed' as const })),
    })
    const container = await renderPanel(api)

    expect(container.textContent).toContain('终端激活异常')
    expect(container.querySelector('[data-current-context]')).toBeNull()
    expect(buttonOf(container, '应用到选中 context')?.disabled).toBe(true)
    expect(buttonOf(container, '重新激活')).toBeDefined()
    expect(container.querySelector('[data-cluster="k-1"] [data-status]')?.getAttribute('data-status')).toBe('error')
  })

  it('deactivates the terminal activation after confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const api = makeApi()
    const container = await renderPanel(api)

    await click(buttonOf(container, '停用终端激活'))
    await flush()
    expect(api.deactivate).toHaveBeenCalled()
    expect(container.textContent).toContain('已停用终端激活')
    confirm.mockRestore()
  })

  it('a late response for the cluster the user left cannot overwrite the new one', async () => {
    let resolveProd!: (value: KubeContextsResult) => void
    const readContexts = vi.fn((id: string) => {
      if (id === 'k-1') return new Promise<KubeContextsResult>(resolve => { resolveProd = resolve })
      return Promise.resolve(stagingView())
    })
    const api = makeApi({ readContexts })
    const container = await renderPanel(api)
    expect(rowNames(container)).toEqual([])

    await click(container.querySelector('[data-cluster="k-2"]') as HTMLElement)
    await flush()
    expect(rowNames(container)).toEqual(['stage'])

    // The abandoned prod read settles last; the sequence guard must drop it.
    await act(async () => { resolveProd(prodView()) })
    await flush()
    expect(rowNames(container)).toEqual(['stage'])
    expect(container.textContent).not.toContain('sh-prod')
  })

  it('shows the empty state with an add action when no cluster is registered', async () => {
    const api = makeApi({ listClusters: vi.fn(async () => []) })
    const container = await renderPanel(api)

    expect(container.textContent).toContain('尚未登记集群')
    expect(container.textContent).toContain('只登记路径')
    expect(buttonOf(container, '添加集群')).toBeDefined()
  })

  it('explains a missing kubectl next to the read error', async () => {
    const api = makeApi({
      readContexts: vi.fn(async () => { throw new KubeApiError('exec: kubectl: not found', 500, 'E_KUBECTL_NOT_FOUND') }),
    })
    const container = await renderPanel(api)

    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('exec: kubectl: not found')
    expect(alert?.textContent).toContain('kubectlPath')
  })
})

describe('KubePanel apply', () => {
  it('opens the confirmation with both contexts and the write target, then submits the snapshot', async () => {
    const api = makeApi()
    const container = await renderPanel(api)

    await click(rowOf(container, 'prod-bj'))
    await click(buttonOf(container, '应用到选中 context'))

    // The dialog restates the current value, the target and the file it writes.
    expect(container.textContent).toContain('切换 context')
    expect(container.textContent).toContain('prod-sh')
    expect(container.textContent).toContain('prod-bj')
    expect(container.textContent).toContain('cluster bj-prod · user admin')
    expect(container.textContent).toContain('/home/u/.kube/config')
    expect(container.textContent).toContain('只替换 current-context 一行')

    await click(buttonOf(container, '应用'))
    await flush()

    expect(vi.mocked(api.useContext)).toHaveBeenCalledWith({
      id: 'k-1',
      context: 'prod-bj',
      snapshot: SNAPSHOT,
    })
    // A successful switch closes the dialog, says what happened and re-reads.
    expect(container.textContent).toContain('已切换到 prod-bj')
    expect(vi.mocked(api.readContexts).mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('a 409 stale file shows the external-change hint, refreshes, and a retry uses the new snapshot', async () => {
    const useContext = vi.fn()
      .mockRejectedValueOnce(new KubeApiError('kubeconfig changed on disk', 409, 'E_STALE_FILE'))
      .mockResolvedValueOnce({ previous: 'prod-sh', current: 'prod-bj', backupId: 'b3' })
    const api = makeApi({ useContext })
    const container = await renderPanel(api)
    const readsBefore = vi.mocked(api.readContexts).mock.calls.length

    await click(rowOf(container, 'prod-bj'))
    await click(buttonOf(container, '应用到选中 context'))
    await click(buttonOf(container, '应用'))
    await flush()

    // The dialog stays open with the explanation, and the panel re-read instead
    // of retrying the write blind.
    expect(container.textContent).toContain('文件已被外部修改')
    expect(vi.mocked(api.readContexts).mock.calls.length).toBeGreaterThan(readsBefore)

    await click(buttonOf(container, '应用'))
    await flush()
    expect(useContext).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('已切换到 prod-bj')
  })
})

describe('KubePanel undo', () => {
  it('restores the newest backup after confirmation', async () => {
    const api = makeApi()
    const container = await renderPanel(api)

    const undo = buttonOf(container, '撤销上次切换')
    expect(undo?.disabled).toBe(false)
    await click(undo)

    expect(container.textContent).toContain('恢复')
    expect(container.textContent).toContain('的 context')
    expect(container.textContent).toContain('用备份覆盖')

    await click(buttonOf(container, '恢复'))
    await flush()
    expect(vi.mocked(api.restore)).toHaveBeenCalledWith({
      id: 'k-1',
      backupId: '20261203-101010-abcdef12.yaml',
      snapshot: SNAPSHOT,
    })
    expect(container.textContent).toContain('已恢复为 prod-old')
  })

  it('keeps undo disabled when the cluster has no backup', async () => {
    const api = makeApi({ listBackups: vi.fn(async () => []) })
    const container = await renderPanel(api)

    const undo = buttonOf(container, '撤销上次切换')
    expect(undo?.disabled).toBe(true)
  })
})

describe('KubePanel terminal hook', () => {
  it('shows the installed hook and uninstalls it after confirmation', async () => {
    const api = makeApi()
    const container = await renderPanel(api)
    expect(container.querySelector('[data-dsh-part="hook"]')?.getAttribute('data-hook-state')).toBe('installed')
    expect(container.textContent).toContain('终端钩子：已安装')
    await click(buttonOf(container, '卸载终端钩子'))
    expect(container.textContent).toContain('将从 /home/u/.zshenv 移除 dsh-kube 钩子块')
    await click(buttonOf(container, '确认卸载'))
    await flush()
    expect(api.uninstallHook).toHaveBeenCalledWith({ profile: { path: '/home/u/.zshenv', mtimeMs: 1, size: 10, sha256: 'b'.repeat(64) } })
    expect(container.textContent).toContain('已卸载终端钩子')
  })

  it('installs the missing hook after showing the path and preview', async () => {
    const base = effectiveStatus('k-1')
    const missing: KubeActivationStatus = {
      ...base,
      hook: { ...base.hook, state: 'missing', snapshot: undefined, exists: false, writable: true },
    }
    const api = makeApi({ activationStatus: vi.fn(async () => missing) })
    const container = await renderPanel(api)
    expect(container.textContent).toContain('终端钩子：未安装')
    await click(buttonOf(container, '安装终端钩子'))
    expect(container.textContent).toContain('文件不存在，将新建')
    expect(container.querySelector('[data-dsh-part="hook-preview"]')?.textContent).toContain('dsh-kube hook (v1)')
    await click(buttonOf(container, '确认安装'))
    await flush()
    expect(api.installHook).toHaveBeenCalledWith({})
    expect(container.textContent).toContain('已安装终端钩子')
  })

  it('offers migrating a legacy export block through the same hook dialog', async () => {
    const legacySnapshot = { path: '/home/u/.zshrc', mtimeMs: 2, size: 20, sha256: 'c'.repeat(64) }
    const base = effectiveStatus('k-1')
    const legacyStatus: KubeActivationStatus = {
      ...base,
      hook: { ...base.hook, state: 'missing', snapshot: undefined, exists: false },
      legacy: { path: '/home/u/.zshrc', snapshot: legacySnapshot, clusterId: 'k-1' },
    }
    const api = makeApi({ activationStatus: vi.fn(async () => legacyStatus) })
    const container = await renderPanel(api)
    expect(container.textContent).toContain('检测到旧版 export 块')
    await click(buttonOf(container, '迁移旧激活块'))
    expect(container.textContent).toContain('将同时移除旧的 export 块')
    await click(buttonOf(container, '确认安装'))
    await flush()
    expect(api.installHook).toHaveBeenCalledWith({ legacy: legacySnapshot })
  })
})
