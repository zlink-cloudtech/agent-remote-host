/**
 * Route tests: the loopback fence, host-connection admission, method dispatch
 * on the exact paths, the error-status matrix, and the end-to-end switch/undo
 * flow over real HTTP.
 */

import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { BackupStore } from '@zlink-cloudtech/kube-core'
import { KubeEngine } from '@zlink-cloudtech/kube-core'
import { makeRoutes } from '../src/routes.ts'
import { KUBE_API } from '../src/protocol.ts'
import { ClusterStore, KubeError } from '@zlink-cloudtech/kube-core'
import { makeFakeKubectl } from '../../../core/kube-core/tests/helpers/fake-kubectl.ts'

const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** One registered cluster wired to a fake kubectl. */
interface Fixture {
  dir: string
  store: ClusterStore
  engine: KubeEngine
  clusterId: string
  kubeconfig: string
  profile: string
  view: unknown
  env: NodeJS.ProcessEnv
}

/** The merged view fixture. */
const VIEW = {
  'current-context': 'prod',
  contexts: [
    { name: 'prod', context: { cluster: 'sh-prod', user: 'admin' } },
    { name: 'staging', context: { cluster: 'sh-stage', user: 'admin' } },
  ],
}

/** Build a real engine behind the routes. */
function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-routes-'))
  dirs.push(dir)
  const fake = makeFakeKubectl(join(dir, 'bin'))
  fake.setView(VIEW)
  const kubeconfig = join(dir, 'config')
  writeFileSync(kubeconfig, 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n', { encoding: 'utf8', mode: 0o600 })
  const profile = join(dir, '.zshrc')
  writeFileSync(profile, 'export FOO=1\n', { encoding: 'utf8', mode: 0o600 })
  const store = new ClusterStore(join(dir, 'dsh-kube.json'))
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh' }
  const engine = new KubeEngine(store, {
    dataDir: dir,
    // The plugin's exportToHost setting defaults on (kube-core defaults off).
    exportToHost: true,
    kubectlPath: fake.bin,
    backups: new BackupStore(join(dir, 'backups')),
    home: dir,
    shellProfilePath: profile,
    profileBackups: join(dir, 'profile-backups'),
    env,
    platform: 'darwin',
    stateFile: join(dir, 'dsh-kube.active'),
  })
  const cluster = store.create({ name: 'prod', kubeconfigPaths: [kubeconfig] })
  store.setActivation({ clusterId: cluster.id, effector: 'manual', files: [kubeconfig], activatedAt: Date.now() })
  return { dir, store, engine, clusterId: cluster.id, kubeconfig, profile, view: VIEW, env }
}

/** Start one HTTP server dispatching the exact-path routes. */
async function serve(routes: WebRoute[]): Promise<{ port: number; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    const route = routes.find(candidate => candidate.kind === 'exact' && candidate.path === path)
    if (route === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    void route.handler(req, res)
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()) }),
  }
}

/** One HTTP response with its decoded JSON body. */
interface Reply {
  status: number
  json: Record<string, unknown>
}

/** Call one route over a real socket. */
function call(port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      method,
      headers: {
        ...(payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) }),
        ...headers,
      },
    }, (res) => {
      let text = ''
      res.on('data', (chunk: Buffer) => { text += chunk.toString('utf8') })
      res.on('end', () => {
        let json: Record<string, unknown> = {}
        try { json = text === '' ? {} : JSON.parse(text) as Record<string, unknown> } catch { json = { raw: text } }
        resolve({ status: res.statusCode ?? 0, json })
      })
    })
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

describe('admission fence', () => {
  let fixture: Fixture
  let server: { port: number; close: () => Promise<void> }
  const routes = () => makeRoutes({ store: fixture.store, engine: fixture.engine })

  beforeAll(async () => {
    fixture = makeFixture()
    server = await serve(routes())
  })

  afterAll(async () => { await server.close() })

  it('rejects a cross-site request with 403', async () => {
    const reply = await call(server.port, 'GET', KUBE_API.clusters, undefined, { 'sec-fetch-site': 'cross-site' })
    expect(reply.status).toBe(403)
    expect(reply.json).toEqual({ error: 'forbidden: loopback-only' })
  })

  it('rejects a non-loopback Host header', async () => {
    expect((await call(server.port, 'GET', KUBE_API.clusters, undefined, { host: 'evil.example.com' })).status).toBe(403)
  })

  it('rejects a forwarded request the host connection service does not admit', async () => {
    const reply = await call(server.port, 'GET', KUBE_API.clusters, undefined, { 'x-forwarded-for': '203.0.113.9' })
    expect(reply.status).toBe(403)
  })

  it('admits a forwarded request the host connection service accepts', async () => {
    const admit = vi.fn(() => ({ peer: { id: 'browser-1' } }))
    const trusted = makeRoutes({ store: fixture.store, engine: fixture.engine, connection: () => ({ admit }) })
    const trustedServer = await serve(trusted)
    try {
      const reply = await call(trustedServer.port, 'GET', KUBE_API.clusters, undefined, { 'x-forwarded-for': '203.0.113.9' })
      expect(reply.status).toBe(200)
      expect(admit).toHaveBeenCalledTimes(1)
    } finally {
      await trustedServer.close()
    }
  })

  it('releases no route to the webserver auth policy (the fence is the gate)', () => {
    const built = routes()
    expect(built.every(route => route.auth === 'anonymous')).toBe(true)
  })

  it('exposes exactly the eleven documented paths and nothing for resources or logs', () => {
    const built = routes()
    const paths = built.map(route => route.path).sort()
    expect(paths).toEqual([...Object.values(KUBE_API)].sort())
    expect(paths).toHaveLength(11)
    for (const forbidden of ['/api/dsh-kube/pods', '/api/dsh-kube/logs', '/api/dsh-kube/describe', '/api/dsh-kube/exec']) {
      expect(paths).not.toContain(forbidden)
    }
  })
})

describe('method dispatch', () => {
  let fixture: Fixture
  let server: { port: number; close: () => Promise<void> }

  beforeAll(async () => {
    fixture = makeFixture()
    server = await serve(makeRoutes({ store: fixture.store, engine: fixture.engine }))
  })

  afterAll(async () => { await server.close() })

  it('answers 405 for a wrong method on every path', async () => {
    const cases: Array<[string, string]> = [
      ['PUT', KUBE_API.clusters],
      ['POST', KUBE_API.cluster],
      ['POST', KUBE_API.contexts + '?id=' + fixture.clusterId],
      ['GET', KUBE_API.useContext],
      ['POST', KUBE_API.backups + '?id=' + fixture.clusterId],
      ['GET', KUBE_API.restore],
      ['GET', KUBE_API.hookInstall],
      ['GET', KUBE_API.hookUninstall],
    ]
    for (const [method, path] of cases) {
      const reply = await call(server.port, method, path)
      expect(reply.status, `${method} ${path}`).toBe(405)
      expect(reply.json.error).toContain('method not allowed')
    }
  })
})

describe('cluster CRUD', () => {
  let fixture: Fixture
  let server: { port: number; close: () => Promise<void> }

  beforeAll(async () => {
    fixture = makeFixture()
    server = await serve(makeRoutes({ store: fixture.store, engine: fixture.engine }))
  })

  afterAll(async () => { await server.close() })

  it('lists, creates, patches and deletes a cluster', async () => {
    const listed = await call(server.port, 'GET', KUBE_API.clusters)
    expect(listed.status).toBe(200)
    expect((listed.json.clusters as unknown[]).length).toBe(1)

    const created = await call(server.port, 'POST', KUBE_API.clusters, { name: 'staging', kubeconfigPaths: ['/tmp/staging.yaml'] })
    expect(created.status).toBe(201)
    const cluster = created.json.cluster as Record<string, unknown>
    expect(cluster.name).toBe('staging')
    expect(cluster.id).toMatch(/^k-[0-9a-f]{8}$/)

    const id = cluster.id as string
    const fetched = await call(server.port, 'GET', `${KUBE_API.cluster}?id=${id}`)
    expect(fetched.status).toBe(200)
    expect((fetched.json.cluster as Record<string, unknown>).name).toBe('staging')

    const patched = await call(server.port, 'PATCH', `${KUBE_API.cluster}?id=${id}`, { name: 'staging-2', description: 'note' })
    expect(patched.status).toBe(200)
    expect((patched.json.cluster as Record<string, unknown>).name).toBe('staging-2')
    expect((patched.json.cluster as Record<string, unknown>).description).toBe('note')

    const removed = await call(server.port, 'DELETE', `${KUBE_API.cluster}?id=${id}`)
    expect(removed.status).toBe(200)
    expect(removed.json).toEqual({ removed: true })
    expect((await call(server.port, 'GET', `${KUBE_API.cluster}?id=${id}`)).status).toBe(404)
  })

  it('answers 400 for an invalid body and for a duplicate name', async () => {
    expect((await call(server.port, 'POST', KUBE_API.clusters, { name: '' })).status).toBe(400)
    expect((await call(server.port, 'POST', KUBE_API.clusters, { name: 'x', kubeconfigPaths: [] })).status).toBe(400)
    const duplicate = await call(server.port, 'POST', KUBE_API.clusters, { name: 'prod', kubeconfigPaths: ['/tmp/other.yaml'] })
    expect(duplicate.status).toBe(400)
    expect(duplicate.json.code).toBe('E_INVALID_NAME')
    // An empty body is not a JSON object.
    expect((await call(server.port, 'POST', KUBE_API.clusters)).status).toBe(400)
  })

  it('answers 400 when the id query parameter is missing', async () => {
    const reply = await call(server.port, 'GET', KUBE_API.cluster)
    expect(reply.status).toBe(400)
    expect(reply.json.code).toBe('E_INVALID_INPUT')
    expect((await call(server.port, 'DELETE', KUBE_API.cluster)).status).toBe(400)
  })

  it('answers 404 for an unknown cluster', async () => {
    const reply = await call(server.port, 'GET', `${KUBE_API.cluster}?id=k-deadbeef`)
    expect(reply.status).toBe(404)
    expect(reply.json.code).toBe('E_CLUSTER_REMOVED')
    expect((await call(server.port, 'DELETE', `${KUBE_API.cluster}?id=k-deadbeef`)).status).toBe(404)
    expect((await call(server.port, 'GET', `${KUBE_API.contexts}?id=k-deadbeef`)).status).toBe(404)
    expect((await call(server.port, 'GET', `${KUBE_API.backups}?id=k-deadbeef`)).status).toBe(404)
  })

  it('answers 400 when use-context has no target', async () => {
    const reply = await call(server.port, 'POST', KUBE_API.useContext, { id: fixture.clusterId })
    expect(reply.status).toBe(400)
    expect(reply.json.code).toBe('E_INVALID_INPUT')
  })
})

describe('read / switch / undo over HTTP', () => {
  let fixture: Fixture
  let server: { port: number; close: () => Promise<void> }

  beforeAll(async () => {
    fixture = makeFixture()
    server = await serve(makeRoutes({ store: fixture.store, engine: fixture.engine }))
  })

  afterAll(async () => { await server.close() })

  it('returns the flat contexts result the panel consumes', async () => {
    const reply = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
    expect(reply.status).toBe(200)
    expect(reply.json.current).toBe('prod')
    expect(reply.json.writeTarget).toBe(fixture.kubeconfig)
    expect((reply.json.contexts as Array<{ name: string }>).map(row => row.name)).toEqual(['prod', 'staging'])
    expect((reply.json.snapshot as { files: unknown[] }).files).toHaveLength(1)
    expect(reply.json.warnings).toEqual([])
  })

  it('switches the context, then restores the newest backup', async () => {
    const read = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
    const applied = await call(server.port, 'POST', KUBE_API.useContext, {
      id: fixture.clusterId,
      context: 'staging',
      snapshot: read.json.snapshot,
    })
    expect(applied.status).toBe(200)
    expect(applied.json.current).toBe('staging')
    expect(applied.json.previous).toBe('prod')
    expect(typeof applied.json.backupId).toBe('string')

    const backups = await call(server.port, 'GET', `${KUBE_API.backups}?id=${fixture.clusterId}`)
    expect(backups.status).toBe(200)
    expect((backups.json.backups as Array<{ id: string }>).map(entry => entry.id)).toEqual([applied.json.backupId])

    const afterSwitch = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
    const restored = await call(server.port, 'POST', KUBE_API.restore, {
      id: fixture.clusterId,
      snapshot: afterSwitch.json.snapshot,
    })
    expect(restored.status).toBe(200)
    expect(restored.json.current).toBe('prod')
    const afterRestore = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
    expect(afterRestore.json.current).toBe('prod')
  })

  it('answers 409 when the kubeconfig changed after the read', async () => {
    const read = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
    writeFileSync(fixture.kubeconfig, 'apiVersion: v1\ncurrent-context: prod\n# external edit\n', 'utf8')
    const stale = await call(server.port, 'POST', KUBE_API.useContext, {
      id: fixture.clusterId,
      context: 'staging',
      snapshot: read.json.snapshot,
    })
    expect(stale.status).toBe(409)
    expect(stale.json.code).toBe('E_STALE_FILE')
  })

  it('answers 409 when the snapshot is malformed', async () => {
    const reply = await call(server.port, 'POST', KUBE_API.useContext, {
      id: fixture.clusterId,
      context: 'staging',
      snapshot: { files: 'nope' },
    })
    expect(reply.status).toBe(400)
    expect(reply.json.code).toBe('E_INVALID_INPUT')
  })
})

describe('activation', () => {
  let fixture: Fixture
  let server: { port: number; close: () => Promise<void> }

  beforeAll(async () => {
    fixture = makeFixture()
    server = await serve(makeRoutes({ store: fixture.store, engine: fixture.engine }))
  })

  afterAll(async () => { await server.close() })

  it('reports the manual activation and previews the requested cluster', async () => {
    const result = await call(server.port, 'GET', KUBE_API.activation + '?cluster=' + fixture.clusterId)
    expect(result.status).toBe(200)
    const activation = result.json.activation as Record<string, unknown>
    expect(activation.active).toBe(true)
    expect(activation.effective).toBe(true)
    expect(activation.effector).toBe('manual')
    expect(activation.files).toEqual([fixture.kubeconfig])
    expect(activation.hostEnv).toEqual({ enabled: true, applied: false })
    expect((activation.hook as Record<string, unknown>).state).toBe('missing')
  })

  it('activates through the state file and Host env, then deactivates', async () => {
    const activated = await call(server.port, 'POST', KUBE_API.activate, { id: fixture.clusterId, effector: 'shell-profile' })
    expect(activated.status).toBe(200)
    expect((activated.json.activation as Record<string, unknown>).effective).toBe(true)
    expect(readFileSync(join(fixture.dir, 'dsh-kube.active'), 'utf8')).toBe(fixture.kubeconfig + '\n')
    expect(fixture.env.KUBECONFIG).toBe(fixture.kubeconfig)
    expect(readFileSync(fixture.profile, 'utf8')).toBe('export FOO=1\n')

    const deactivated = await call(server.port, 'POST', KUBE_API.deactivate, {})
    expect(deactivated.status).toBe(200)
    expect((deactivated.json.activation as Record<string, unknown>).active).toBe(false)
    expect(fixture.env.KUBECONFIG).toBeUndefined()
  })

  it('installs and removes the shell hook with its snapshot', async () => {
    const before = await call(server.port, 'GET', KUBE_API.activation + '?cluster=' + fixture.clusterId)
    const hook = (before.json.activation as { hook: { snapshot?: unknown } }).hook
    expect(hook.snapshot).toBeDefined()
    const installed = await call(server.port, 'POST', KUBE_API.hookInstall, { profile: hook.snapshot })
    expect(installed.status).toBe(200)
    expect((installed.json.activation as { hook: { state: string } }).hook.state).toBe('installed')
    expect(readFileSync(fixture.profile, 'utf8')).toContain('# >>> dsh-kube hook (v1) >>>')

    const after = await call(server.port, 'GET', KUBE_API.activation + '?cluster=' + fixture.clusterId)
    const nextSnapshot = (after.json.activation as { hook: { snapshot?: unknown } }).hook.snapshot
    const removed = await call(server.port, 'POST', KUBE_API.hookUninstall, { profile: nextSnapshot })
    expect(removed.status).toBe(200)
    expect((removed.json.activation as { hook: { state: string } }).hook.state).toBe('missing')
    expect(readFileSync(fixture.profile, 'utf8')).toBe('export FOO=1\n')
  })

  it('refuses a stale hook snapshot instead of overwriting it', async () => {
    const before = await call(server.port, 'GET', KUBE_API.activation + '?cluster=' + fixture.clusterId)
    const snapshot = (before.json.activation as { hook: { snapshot?: unknown } }).hook.snapshot
    writeFileSync(fixture.profile, 'export FOO=1\n# external\n')
    const result = await call(server.port, 'POST', KUBE_API.hookInstall, { profile: snapshot })
    expect(result.status).toBe(409)
    expect(result.json.code).toBe('E_STALE_FILE')
    expect(readFileSync(fixture.profile, 'utf8')).toBe('export FOO=1\n# external\n')
  })

  it('refuses to delete the active cluster', async () => {
    const activated = await call(server.port, 'POST', KUBE_API.activate, { id: fixture.clusterId })
    expect(activated.status).toBe(200)
    const removed = await call(server.port, 'DELETE', KUBE_API.cluster + '?id=' + fixture.clusterId)
    expect(removed.status).toBe(409)
    expect(removed.json.code).toBe('E_CLUSTER_ACTIVE')
  })
})

describe('error mapping', () => {
  /** A stub engine that can fail on demand. */
  class StubEngine {
    failure: Error | undefined
    async read(): Promise<never> {
      if (this.failure !== undefined) throw this.failure
      throw new Error('unreachable')
    }
    async apply(): Promise<never> {
      if (this.failure !== undefined) throw this.failure
      throw new Error('unreachable')
    }
    async restore(): Promise<never> { throw new Error('unreachable') }
    async backupsOf(): Promise<never> { throw new Error('unreachable') }
    list(): unknown[] { return [] }
    find(): undefined { return undefined }
    dropCache(): void {}
  }

  let fixture: Fixture

  beforeAll(() => { fixture = makeFixture() })

  /** Serve a stub engine whose calls throw `failure`. */
  async function withFailure(failure: Error): Promise<{ port: number; close: () => Promise<void> }> {
    const stub = new StubEngine()
    stub.failure = failure
    return serve(makeRoutes({ store: fixture.store, engine: stub as unknown as KubeEngine }))
  }

  it('maps unexpected failures to 500 with a message', async () => {
    const server = await withFailure(new Error('boom'))
    try {
      const reply = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
      expect(reply.status).toBe(500)
      expect(reply.json.error).toBe('boom')
      expect(reply.json.code).toBeUndefined()
    } finally {
      await server.close()
    }
  })

  it('maps a kubectl failure to 500 with its stable code', async () => {
    const server = await withFailure(new KubeError('E_KUBECTL_NOT_FOUND', 'kubectl missing'))
    try {
      const reply = await call(server.port, 'GET', `${KUBE_API.contexts}?id=${fixture.clusterId}`)
      expect(reply.status).toBe(500)
      expect(reply.json.code).toBe('E_KUBECTL_NOT_FOUND')
    } finally {
      await server.close()
    }
  })

  it('maps E_LOCKED to 409', async () => {
    const server = await withFailure(new KubeError('E_LOCKED', 'busy'))
    try {
      const reply = await call(server.port, 'POST', KUBE_API.useContext, { id: fixture.clusterId, context: 'staging' })
      expect(reply.status).toBe(409)
      expect(reply.json.code).toBe('E_LOCKED')
    } finally {
      await server.close()
    }
  })
})