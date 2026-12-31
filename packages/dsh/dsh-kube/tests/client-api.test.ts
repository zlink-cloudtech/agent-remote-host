/**
 * The browser API client's 404 story: DSH answers every unregistered `/api`
 * path with a plain-text 404, so one status covers two very different causes.
 * The client must claim "plugin disabled" only when the whole route family is
 * gone, and must report a Host build older than the browser bundle (rebuilt but
 * not restarted) otherwise. A route-authored 404 keeps its own JSON body.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KubeApi, KubeApiError } from '../src/client/api.ts'
import { tt } from '../src/client/locales.ts'
import { KUBE_API } from '../src/protocol.ts'

/** One request the stubbed fetch saw. */
interface RecordedCall {
  url: string
  method: string
}

/** Answer every fetch through `answer` and record the requests in order. */
function stubFetch(answer: (url: string, method: string) => Response): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    calls.push({ url, method })
    return answer(url, method)
  }))
  return calls
}

/** DSH's shared /api handler answer for an unregistered path. */
function dshNotFound(): Response {
  return new Response('not found', { status: 404 })
}

/** A JSON answer, used for both success and route-authored failures. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Await a promise expected to reject and return its KubeApiError. */
async function rejectionOf(promise: Promise<unknown>): Promise<KubeApiError> {
  try {
    await promise
  } catch (cause) {
    if (cause instanceof KubeApiError) return cause
    throw cause
  }
  throw new Error('expected the call to reject')
}

afterEach(() => { vi.unstubAllGlobals() })

describe('KubeApi 404 disambiguation', () => {
  it('reports a stale host, not a disabled plugin, when only the endpoint is missing', async () => {
    const calls = stubFetch(url => (url === KUBE_API.clusters ? json({ clusters: [] }) : dshNotFound()))

    const error = await rejectionOf(new KubeApi().activationStatus('k-1'))

    expect(error.status).toBe(404)
    expect(error.message).toBe(tt('error.hostStale', { endpoint: KUBE_API.activation }))
    expect(error.message).toContain('重启')
    expect(error.message).not.toBe(tt('error.disabled'))
    expect(calls).toEqual([
      { url: `${KUBE_API.activation}?cluster=k-1`, method: 'GET' },
      { url: KUBE_API.clusters, method: 'GET' },
    ])
  })

  it('reports the plugin as disabled when the probe route is missing too', async () => {
    const calls = stubFetch(() => dshNotFound())

    const error = await rejectionOf(new KubeApi().activationStatus())

    expect(error.message).toBe(tt('error.disabled'))
    expect(calls).toEqual([
      { url: KUBE_API.activation, method: 'GET' },
      { url: KUBE_API.clusters, method: 'GET' },
    ])
  })

  it('does not probe when the probe route itself is the one that 404s', async () => {
    const calls = stubFetch(() => dshNotFound())

    const error = await rejectionOf(new KubeApi().listClusters())

    expect(error.message).toBe(tt('error.disabled'))
    expect(calls).toHaveLength(1)
  })

  it('treats a JSON 404 with no error text as ambiguous, not as a route failure', async () => {
    stubFetch(url => (url === KUBE_API.clusters ? json({ clusters: [] }) : json({}, 404)))

    const error = await rejectionOf(new KubeApi().readContexts('k-9'))

    expect(error.message).toBe(tt('error.hostStale', { endpoint: KUBE_API.contexts }))
  })

  it('keeps a route-authored 404 body and never probes', async () => {
    const calls = stubFetch(() => json({ error: "cluster 'k-9' is not registered", code: 'E_CLUSTER_REMOVED' }, 404))

    const error = await rejectionOf(new KubeApi().readContexts('k-9'))

    expect(error.message).toBe("cluster 'k-9' is not registered")
    expect(error.code).toBe('E_CLUSTER_REMOVED')
    expect(calls).toHaveLength(1)
  })

  it('falls back to the restart hint when the probe cannot be read', async () => {
    stubFetch(url => {
      if (url === KUBE_API.activation) return dshNotFound()
      throw new Error('host went away')
    })

    const error = await rejectionOf(new KubeApi().activationStatus())

    expect(error.message).toBe(tt('error.hostStale', { endpoint: KUBE_API.activation }))
  })

  it('does not probe on non-404 failures and keeps the HTTP copy', async () => {
    const calls = stubFetch(() => new Response('boom', { status: 500 }))

    const error = await rejectionOf(new KubeApi().listBackups('k-1'))

    expect(error.message).toBe('HTTP 500: invalid JSON response')
    expect(calls).toHaveLength(1)
  })

  it('unwraps a successful payload without probing', async () => {
    const calls = stubFetch(url => (url.startsWith(KUBE_API.activation) ? json({ activation: { active: true } }) : json({})))

    await expect(new KubeApi().activationStatus('k-1')).resolves.toEqual({ active: true })
    expect(calls).toHaveLength(1)
  })
})
