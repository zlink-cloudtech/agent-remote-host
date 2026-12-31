/**
 * The `/api/dsh-kube` route family.
 *
 * Nine exact paths, one handler each, dispatching by HTTP method (the
 * webserver's keyed route registry rejects duplicate paths). Every entry runs
 * the same admission first: the host's own connection decision when it admits
 * the request, otherwise the strict loopback fence — a forwarding header alone
 * never admits anybody.
 *
 * These routes are the only surface that receives kubeconfig paths: the panel
 * runs on this machine as the user, while the agent tools and the `dshKube`
 * service are path-free by contract.
 *
 * @module @zlink-cloudtech/dsh-kube/routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { asJsonObject, readJsonBody, writeJson } from './http.ts'
import { isLoopbackRequest } from './loopback.ts'
import { connectionAdmits, type HostConnectionReader } from './connection-trust.ts'
import type { KubeEngine } from '@zlink-cloudtech/kube-core'
import {
  KUBE_API,
  type KubeClusterPatch,
  type KubeClusterPayload,
  type KubeErrorCode,
  type KubeFileSnapshot,
  type KubeSnapshot,
} from './protocol.ts'
import { KubeError, type ClusterStore } from '@zlink-cloudtech/kube-core'

/** Route family dependencies. */
export interface KubeRoutesDeps {
  /** The cluster registration store. */
  store: ClusterStore
  /** The engine every read and write goes through. */
  engine: KubeEngine
  /** Optional host connection trust decision, read afresh for each request. */
  connection?: HostConnectionReader
}

/** HTTP status for one engine/store failure. */
function statusOf(error: unknown): number {
  if (!(error instanceof KubeError)) return 500
  switch (error.code) {
    case 'E_INVALID_INPUT':
    case 'E_INVALID_NAME':
    case 'E_AMBIGUOUS':
    case 'E_PROFILE_UNSUPPORTED':
    case 'E_PROFILE_NOT_FOUND':
    case 'E_PROFILE_NOT_TEXT':
    case 'E_PROFILE_TOO_LARGE':
      return 400
    case 'E_CLUSTER_REMOVED':
      return 404
    case 'E_STALE_FILE':
    case 'E_LOCKED':
    case 'E_CLUSTER_NOT_ACTIVE':
    case 'E_CLUSTER_ACTIVE':
    case 'E_ACTIVATION_DRIFT':
    case 'E_ACTIVE_PROFILE_CHANGED':
    case 'E_PROFILE_AMBIGUOUS':
    case 'E_NO_KUBECONFIG':
      return 409
    default:
      return 500
  }
}

/** Write the uniform error body for a thrown failure. */
function writeFailure(res: ServerResponse, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  const code: KubeErrorCode | undefined = error instanceof KubeError ? error.code : undefined
  writeJson(res, statusOf(error), { error: message, ...(code !== undefined ? { code } : {}) })
}

/** Narrow a value to a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate the optimistic-lock snapshot a write request echoes back. */
function parseSnapshot(value: unknown): KubeSnapshot | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) throw new KubeError('E_INVALID_INPUT', 'snapshot must be an object')
  const writeTarget = value.writeTarget
  if (typeof writeTarget !== 'string' || writeTarget === '') {
    throw new KubeError('E_INVALID_INPUT', 'snapshot.writeTarget is required')
  }
  if (!Array.isArray(value.files)) throw new KubeError('E_INVALID_INPUT', 'snapshot.files must be an array')
  const files: KubeFileSnapshot[] = value.files.map(entry => {
    if (!isRecord(entry)) throw new KubeError('E_INVALID_INPUT', 'snapshot.files entries must be objects')
    const { path, mtimeMs, size, sha256 } = entry
    if (typeof path !== 'string' || typeof mtimeMs !== 'number' || typeof size !== 'number' || typeof sha256 !== 'string') {
      throw new KubeError('E_INVALID_INPUT', 'snapshot.files entries must carry path, mtimeMs, size and sha256')
    }
    return { path, mtimeMs, size, sha256 }
  })
  return { writeTarget, files }
}

/** Validate one profile file snapshot echoed by the panel. */
function parseFileSnapshot(value: unknown): KubeFileSnapshot | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) throw new KubeError('E_INVALID_INPUT', 'profile must be a file snapshot object')
  const { path, mtimeMs, size, sha256 } = value
  if (typeof path !== 'string' || path === '') throw new KubeError('E_INVALID_INPUT', 'profile.path is required')
  if (typeof mtimeMs !== 'number' || typeof size !== 'number' || typeof sha256 !== 'string') {
    throw new KubeError('E_INVALID_INPUT', 'profile must carry path, mtimeMs, size and sha256')
  }
  return { path, mtimeMs, size, sha256 }
}

/**
 * Build every `/api/dsh-kube` route.
 * @param deps - store, engine and the optional connection reader.
 * @returns the exact-path routes to register with the webserver.
 */
export function makeRoutes(deps: KubeRoutesDeps): WebRoute[] {
  const { store, engine } = deps

  /** The loopback / host-connection fence every entry runs first. */
  const admits = (req: IncomingMessage): boolean => connectionAdmits(deps.connection?.(), req) || isLoopbackRequest(req)

  /** Read the JSON body, answering 400 when it is absent or not an object. */
  const body = async (req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | undefined> => {
    const parsed = await readJsonBody(req)
    const object = asJsonObject(parsed)
    if (object === undefined) {
      writeJson(res, 400, { error: 'invalid JSON body', code: 'E_INVALID_INPUT' satisfies KubeErrorCode })
      return undefined
    }
    return object
  }

  /** Answer 405 and report the method that was refused. */
  const methodNotAllowed = (res: ServerResponse, req: IncomingMessage): void => {
    writeJson(res, 405, { error: `method not allowed: ${req.method ?? ''}` })
  }

  /** Answer 403 when the admission fence refuses the request. */
  const refuse = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (admits(req)) return false
    writeJson(res, 403, { error: 'forbidden: loopback-only' })
    return true
  }

  /** Read a required query parameter. */
  const requireQuery = (url: URL, name: string): string => {
    const value = url.searchParams.get(name)
    if (value === null || value === '') throw new KubeError('E_INVALID_INPUT', `${name} query parameter is required`)
    return value
  }

  return [
    // -------------------------------------------------------- /clusters
    {
      kind: 'exact',
      path: KUBE_API.clusters,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        const method = req.method ?? 'GET'
        if (method === 'GET') {
          writeJson(res, 200, { clusters: engine.list() })
          return
        }
        if (method !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const record = store.create(payload as unknown as KubeClusterPayload)
          engine.dropCache(record.id)
          const cluster = engine.find(record.id)
          if (cluster === undefined) throw new KubeError('E_CLUSTER_REMOVED', `cluster '${record.id}' is not registered`)
          writeJson(res, 201, { cluster })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ---------------------------------------------------------- /cluster
    {
      kind: 'exact',
      path: KUBE_API.cluster,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        const method = req.method ?? 'GET'
        if (method !== 'GET' && method !== 'PATCH' && method !== 'DELETE') {
          methodNotAllowed(res, req)
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const id = requireQuery(url, 'id')
          if (method === 'GET') {
            const cluster = engine.find(id)
            if (cluster === undefined) throw new KubeError('E_CLUSTER_REMOVED', `cluster '${id}' is not registered`)
            writeJson(res, 200, { cluster })
            return
          }
          if (method === 'PATCH') {
            const payload = await body(req, res)
            if (payload === undefined) return
            store.update(id, payload as unknown as KubeClusterPatch)
            engine.dropCache(id)
            const cluster = engine.find(id)
            if (cluster === undefined) throw new KubeError('E_CLUSTER_REMOVED', `cluster '${id}' is not registered`)
            writeJson(res, 200, { cluster })
            return
          }
          if (method === 'DELETE') {
            store.delete(id)
            engine.dropCache(id)
            writeJson(res, 200, { removed: true })
            return
          }
          methodNotAllowed(res, req)
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // --------------------------------------------------------- /contexts
    {
      kind: 'exact',
      path: KUBE_API.contexts,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? 'GET') !== 'GET') {
          methodNotAllowed(res, req)
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          writeJson(res, 200, await engine.read(requireQuery(url, 'id')))
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ------------------------------------------------------ /use-context
    {
      kind: 'exact',
      path: KUBE_API.useContext,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const id = typeof payload.id === 'string' ? payload.id : ''
          const context = typeof payload.context === 'string' ? payload.context : ''
          if (id === '') throw new KubeError('E_INVALID_INPUT', 'id is required')
          if (context.trim() === '') throw new KubeError('E_INVALID_INPUT', 'context is required')
          const snapshot = parseSnapshot(payload.snapshot)
          writeJson(res, 200, await engine.apply(id, context, snapshot))
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ---------------------------------------------------------- /backups
    {
      kind: 'exact',
      path: KUBE_API.backups,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? 'GET') !== 'GET') {
          methodNotAllowed(res, req)
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          writeJson(res, 200, { backups: await engine.backupsOf(requireQuery(url, 'id')) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ---------------------------------------------------------- /restore
    {
      kind: 'exact',
      path: KUBE_API.restore,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const id = typeof payload.id === 'string' ? payload.id : ''
          if (id === '') throw new KubeError('E_INVALID_INPUT', 'id is required')
          const backupId = typeof payload.backupId === 'string' && payload.backupId !== '' ? payload.backupId : undefined
          const snapshot = parseSnapshot(payload.snapshot)
          writeJson(res, 200, await engine.restore(id, backupId, snapshot))
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ------------------------------------------------------- /activation
    {
      kind: 'exact',
      path: KUBE_API.activation,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? 'GET') !== 'GET') {
          methodNotAllowed(res, req)
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const cluster = url.searchParams.get('cluster') ?? undefined
          writeJson(res, 200, { activation: await engine.activationStatus(cluster === '' ? undefined : cluster) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // --------------------------------------------------------- /activate
    {
      kind: 'exact',
      path: KUBE_API.activate,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const id = typeof payload.id === 'string' ? payload.id : ''
          if (id === '') throw new KubeError('E_INVALID_INPUT', 'id is required')
          // `effector` and `profile` from older clients are accepted and ignored:
          // activation now projects the state file and Host env only.
          writeJson(res, 200, { activation: await engine.activate(id) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ------------------------------------------------------- /deactivate
    {
      kind: 'exact',
      path: KUBE_API.deactivate,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const snapshot = parseFileSnapshot(payload.profile)
          writeJson(res, 200, { activation: await engine.deactivate(snapshot) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // ----------------------------------------------------- /hook/install
    {
      kind: 'exact',
      path: KUBE_API.hookInstall,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const snapshot = parseFileSnapshot(payload.profile)
          const legacy = parseFileSnapshot(payload.legacy)
          writeJson(res, 200, { activation: await engine.installHook(snapshot, legacy) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
    // --------------------------------------------------- /hook/uninstall
    {
      kind: 'exact',
      path: KUBE_API.hookUninstall,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (refuse(req, res)) return
        if ((req.method ?? '') !== 'POST') {
          methodNotAllowed(res, req)
          return
        }
        const payload = await body(req, res)
        if (payload === undefined) return
        try {
          const snapshot = parseFileSnapshot(payload.profile)
          writeJson(res, 200, { activation: await engine.uninstallHook(snapshot) })
        } catch (error) {
          writeFailure(res, error)
        }
      },
    },
  ]
}
