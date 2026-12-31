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
  type KubeHookInstallRequest,
  type KubeHookUninstallRequest,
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
 * The one endpoint every Host build has served since the first release, used as
 * the probe that separates "the plugin is off" from "the Host build is older
 * than this browser bundle".
 */
const PROBE_ENDPOINT = KUBE_API.clusters

/**
 * Explain a 404 this package's own routes did not author.
 *
 * DSH answers every unregistered `/api` path with a plain-text `404 not found`,
 * so the status alone is ambiguous: the whole `/api/dsh-kube` family may be
 * unmounted (plugin disabled), or only this endpoint may be missing because the
 * Host process still runs an older build than the bundle the browser received
 * after a rebuild. The probe decides: a 404 there means the family is absent,
 * any other answer means the Host is up and only this endpoint is unknown.
 * @param endpoint - the path whose 404 must be explained.
 * @returns the error to throw.
 */
async function explainMissingEndpoint(endpoint: string): Promise<KubeApiError> {
  if (endpoint === PROBE_ENDPOINT) return new KubeApiError(tt('error.disabled'), 404)
  let probeStatus: number | undefined
  try {
    const probe = await fetch(PROBE_ENDPOINT)
    probeStatus = probe.status
    await probe.body?.cancel()
  } catch {
    // The failing request did get an answer, so an unreachable probe means the
    // Host is no longer serving this page; the restart hint still fits best.
    probeStatus = undefined
  }
  if (probeStatus === 404) return new KubeApiError(tt('error.disabled'), 404)
  return new KubeApiError(tt('error.hostStale', { endpoint }), 404)
}

/**
 * Parse a JSON response or throw a {@link KubeApiError}.
 *
 * The route family answers errors as `{ error, code? }`; a body that is not
 * JSON at all keeps the HTTP status as the message. A 404 without that body is
 * ambiguous (disabled plugin versus a Host build that predates this endpoint),
 * so it goes through {@link explainMissingEndpoint} instead of claiming the
 * plugin is disabled.
 * @param endpoint - the route path the response belongs to.
 * @param response - the fetch response to read.
 * @returns the parsed body on success.
 */
async function readJson<T>(endpoint: string, response: Response): Promise<T> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    if (response.status === 404) throw await explainMissingEndpoint(endpoint)
    throw new KubeApiError(`HTTP ${response.status}: invalid JSON response`, response.status)
  }
  if (!response.ok) {
    const parsed = typeof body === 'object' && body !== null ? body as Partial<KubeErrorBody> : undefined
    const message = typeof parsed?.error === 'string' && parsed.error !== '' ? parsed.error : undefined
    const code = parsed?.code
    // A route-authored 404 (E_CLUSTER_REMOVED) carries its own JSON body; only a
    // bodyless or DSH-generated 404 is open to the disabled-versus-stale question.
    if (message !== undefined) throw new KubeApiError(message, response.status, code)
    if (response.status === 404) throw await explainMissingEndpoint(endpoint)
    throw new KubeApiError(`HTTP ${response.status}`, response.status, code)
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
    const body = await readJson<KubeClusterList>(KUBE_API.clusters, response)
    return body.clusters
  }

  /** Create one cluster registration. */
  async createCluster(payload: KubeClusterPayload): Promise<KubeClusterSummary> {
    const response = await fetch(KUBE_API.clusters, jsonBody(payload))
    const body = await readJson<KubeClusterResult>(KUBE_API.clusters, response)
    return body.cluster
  }

  /** Patch one cluster; omitted fields keep their stored value. */
  async updateCluster(id: string, patch: KubeClusterPatch): Promise<KubeClusterSummary> {
    const response = await fetch(KUBE_API.cluster + query({ id }), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const body = await readJson<KubeClusterResult>(KUBE_API.cluster, response)
    return body.cluster
  }

  /** Remove one cluster registration; no kubeconfig file is touched. */
  async deleteCluster(id: string): Promise<void> {
    const response = await fetch(KUBE_API.cluster + query({ id }), { method: 'DELETE' })
    await readJson<KubeDeleteResult>(KUBE_API.cluster, response)
  }

  /** Read the merged view of one cluster: current context, rows, write target, snapshot. */
  async readContexts(id: string): Promise<KubeContextsResult> {
    const response = await fetch(KUBE_API.contexts + query({ id }))
    return readJson<KubeContextsResult>(KUBE_API.contexts, response)
  }

  /** Switch the active context; the request echoes the read snapshot back. */
  async useContext(request: KubeApplyRequest): Promise<KubeApplyResult> {
    const response = await fetch(KUBE_API.useContext, jsonBody(request))
    return readJson<KubeApplyResult>(KUBE_API.useContext, response)
  }

  /** Backups of one cluster, newest first. */
  async listBackups(id: string): Promise<KubeBackupInfo[]> {
    const response = await fetch(KUBE_API.backups + query({ id }))
    const body = await readJson<KubeBackupList>(KUBE_API.backups, response)
    return body.backups
  }

  /** Restore one backup (newest when no id is given). */
  async restore(request: KubeRestoreRequest): Promise<KubeRestoreResult> {
    const response = await fetch(KUBE_API.restore, jsonBody(request))
    return readJson<KubeRestoreResult>(KUBE_API.restore, response)
  }

  /** Read the terminal activation state, previewing one cluster when given. */
  async activationStatus(clusterId?: string): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.activation + query({ cluster: clusterId }))
    const body = await readJson<{ activation: KubeActivationStatus }>(KUBE_API.activation, response)
    return body.activation
  }

  /** Activate one cluster in the terminal profile, or record a manual activation. */
  async activate(request: KubeActivateRequest): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.activate, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(KUBE_API.activate, response)
    return body.activation
  }

  /** Remove the terminal activation. */
  async deactivate(request: KubeDeactivateRequest = {}): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.deactivate, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(KUBE_API.deactivate, response)
    return body.activation
  }

  /** Install or update the one-time shell hook (optionally migrating a legacy block). */
  async installHook(request: KubeHookInstallRequest = {}): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.hookInstall, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(KUBE_API.hookInstall, response)
    return body.activation
  }

  /** Remove the one-time shell hook. */
  async uninstallHook(request: KubeHookUninstallRequest = {}): Promise<KubeActivationStatus> {
    const response = await fetch(KUBE_API.hookUninstall, jsonBody(request))
    const body = await readJson<{ activation: KubeActivationStatus }>(KUBE_API.hookUninstall, response)
    return body.activation
  }
}
