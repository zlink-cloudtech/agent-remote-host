/**
 * Browser-side API client for the /api/dsh-kube route family. This is the only
 * data access path the K8s panel uses: plain same-origin fetch, no WebSocket,
 * no polling. Ids travel as query parameters (GET/PATCH/DELETE) or inside the
 * request body (use-context / restore), exactly as the route table defines.
 */
import {
  KUBE_API,
  type KubeActivateRequest,
  type KubeActivationStatus,
  type KubeDeactivateRequest,
  type KubeApplyRequest,
  type KubeApplyResult,
  type KubeBackupInfo,
  type KubeBackupList,
  type KubeClusterList,
  type KubeClusterPatch,
  type KubeClusterPayload,
  type KubeClusterResult,
  type KubeClusterSummary,
  type KubeContextsResult,
  type KubeDeleteResult,
  type KubeErrorBody,
  type KubeErrorCode,
  type KubeRestoreRequest,
  type KubeRestoreResult,
} from '../protocol.ts'
import { tt } from './locales.ts'

/** Error carrying the route's JSON message and stable code. */
export class KubeApiError extends Error {
  /** HTTP status the route answered with (0 when the request never left). */
  readonly status: number
  /** Stable wire code the panel branches on (E_STALE_FILE, E_KUBECTL_NOT_FOUND...). */
  readonly code: KubeErrorCode | undefined

  constructor(message: string, status: number, code?: KubeErrorCode) {
    super(message)
    this.name = 'KubeApiError'
    this.status = status
    this.code = code
  }
}

/**
 * Parse a JSON response or throw a {@link KubeApiError}.
 *
 * The route family answers errors as `{ error, code? }`; a body that is not
 * JSON at all keeps the HTTP status as the message, and a 404 means the Host
 * half is not mounted (plugin disabled), which gets its own actionable copy.
 * @param response - the fetch response to read.
 * @returns the parsed body on success.
 */
async function readJson<T>(response: Response): Promise<T> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    if (response.status === 404) throw new KubeApiError(tt('error.disabled'), 404)
    throw new KubeApiError(`HTTP ${response.status}: invalid JSON response`, response.status)
  }
  if (!response.ok) {
    const parsed = typeof body === 'object' && body !== null ? body as Partial<KubeErrorBody> : undefined
    const message = typeof parsed?.error === 'string' && parsed.error !== ''
      ? parsed.error
      : (response.status === 404 ? tt('error.disabled') : `HTTP ${response.status}`)
    const code = parsed?.code
    throw new KubeApiError(message, response.status, code)
  }
  return body as T
}

/** Query-string helper; empty and undefined values are dropped. */
function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, value)
  }
  const text = search.toString()
  return text === '' ? '' : '?' + text
}

/** JSON request body helper. */
function jsonBody(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

/** The browser half's only data entry point. */
export class KubeApi {
  /** Every registered cluster, in store order. */
  async listClusters(): Promise<KubeClusterSummary[]> {
    const response = await fetch(KUBE_API.clusters)
    const body = await readJson<KubeClusterList>(response)
    return body.clusters
  }

  /** Create one cluster registration. */
  async createCluster(payload: KubeClusterPayload): Promise<KubeClusterSummary> {
    const response = await fetch(KUBE_API.clusters, jsonBody(payload))
    const body = await readJson<KubeClusterResult>(response)
    return body.cluster
  }

  /** Patch one cluster; omitted fields keep their stored value. */
  async updateCluster(id: string, patch: KubeClusterPatch): Promise<KubeClusterSummary> {
    const response = await fetch(KUBE_API.cluster + query({ id }), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const body = await readJson<KubeClusterResult>(response)
    return body.cluster
  }

  /** Remove one cluster registration; no kubeconfig file is touched. */
  async deleteCluster(id: string): Promise<void> {
    const response = await fetch(KUBE_API.cluster + query({ id }), { method: 'DELETE' })
    await readJson<KubeDeleteResult>(response)
  }

  /** Read the merged view of one cluster: current context, rows, write target, snapshot. */
  async readContexts(id: string): Promise<KubeContextsResult> {
    const response = await fetch(KUBE_API.contexts + query({ id }))
    return readJson<KubeContextsResult>(response)
  }

  /** Switch the active context; the request echoes the read snapshot back. */
  async useContext(request: KubeApplyRequest): Promise<KubeApplyResult> {
    const response = await fetch(KUBE_API.useContext, jsonBody(request))
    return readJson<KubeApplyResult>(response)
  }

  /** Backups of one cluster, newest first. */
  async listBackups(id: string): Promise<KubeBackupInfo[]> {
    const response = await fetch(KUBE_API.backups + query({ id }))
    const body = await readJson<KubeBackupList>(response)
    return body.backups
  }

  /** Restore one backup (newest when no id is given). */
  async restore(request: KubeRestoreRequest): Promise<KubeRestoreResult> {
    const response = await fetch(KUBE_API.restore, jsonBody(request))
    return readJson<KubeRestoreResult>(response)
  }

  /** Read the terminal activation state, previewing one cluster when given. */
  async activationStatus(clusterId?: string): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.activation + query({ cluster: clusterId }))
    const body = await readJson<{ activation: KubeActivationStatus }>(response)
    return body.activation
  }

  /** Activate one cluster in the terminal profile, or record a manual activation. */
  async activate(request: KubeActivateRequest): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.activate, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(response)
    return body.activation
  }

  /** Remove the terminal activation. */
  async deactivate(request: KubeDeactivateRequest = {}): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.deactivate, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(response)
    return body.activation
  }
}
