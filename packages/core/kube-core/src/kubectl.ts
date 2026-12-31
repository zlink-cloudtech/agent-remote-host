/**
 * The one executor: `kubectl config` through `spawn` with an argv array.
 *
 * No shell is ever involved — a context name, a path and a flag are separate
 * argv entries — and the kubeconfig is handed over as the child's `KUBECONFIG`
 * environment, never by mutating this process's environment.
 *
 * @module @zlink-cloudtech/kube-core/kubectl
 */

import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, isAbsolute, join, sep } from 'node:path'
import { KubeError } from './store.ts'

/** Default executable name when the plugin config names none. */
export const DEFAULT_KUBECTL = 'kubectl'

/** Default wall clock ceiling for one kubectl invocation. */
export const DEFAULT_COMMAND_TIMEOUT_MS = 10_000

/** One finished kubectl invocation. */
export interface KubectlResult {
  /** Captured standard output, verbatim. */
  stdout: string
  /** Captured standard error, verbatim (this is what the panel shows on failure). */
  stderr: string
  /** Process exit code, or null when the child died without one. */
  code: number | null
}

/** One kubectl invocation. */
export interface RunKubectlOptions {
  /** Resolved executable path or name. */
  bin: string
  /** argv entries after the executable (never a shell string). */
  args: readonly string[]
  /** Merged kubeconfig files; the child receives them as `KUBECONFIG`. */
  kubeconfig?: readonly string[] | string
  /** Wall clock ceiling in milliseconds. */
  timeoutMs?: number
  /** Cancellation: aborting kills the child. */
  signal?: AbortSignal
}

/** Executable candidates for one name on this platform. */
function executableCandidates(name: string): string[] {
  if (process.platform !== 'win32') return [name]
  const extensions = (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(part => part !== '')
  return [name, ...extensions.map(extension => name + extension.toLowerCase()), ...extensions.map(extension => name + extension)]
}

/** Whether one path is an executable file this process may run. */
function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the kubectl executable to run.
 * @param configured - the `kubectlPath` plugin setting (empty means `kubectl`).
 * @returns the path (or bare name) to hand to `spawn`.
 * @throws KubeError E_KUBECTL_NOT_FOUND when no executable matches, with a message naming the `kubectlPath` setting.
 */
export function resolveKubectl(configured?: string): string {
  const wanted = configured?.trim() ?? ''
  const name = wanted === '' ? DEFAULT_KUBECTL : wanted
  if (name.includes('/') || name.includes(sep)) {
    if (!isAbsolute(name)) {
      throw new KubeError('E_KUBECTL_NOT_FOUND', `kubectlPath '${name}' must be an absolute path or a bare executable name`)
    }
    if (isExecutableFile(name)) return name
    throw new KubeError('E_KUBECTL_NOT_FOUND', `kubectl executable '${name}' was not found; set the kubectlPath plugin setting to an existing executable`)
  }
  const searchPath = process.env.PATH ?? ''
  for (const directory of searchPath.split(delimiter)) {
    if (directory === '') continue
    for (const candidate of executableCandidates(name)) {
      const path = join(directory, candidate)
      if (isExecutableFile(path)) return path
    }
  }
  throw new KubeError('E_KUBECTL_NOT_FOUND', `kubectl executable '${name}' was not found on PATH; set the kubectlPath plugin setting to an absolute path`)
}

/**
 * Run one kubectl invocation and collect its output.
 *
 * A non-zero exit is a normal result the caller inspects; only a missing
 * executable, a ceiling, or a cancellation rejects.
 * @param options - executable, argv, kubeconfig and limits.
 * @returns stdout, stderr and the exit code.
 */
export function runKubectl(options: RunKubectlOptions): Promise<KubectlResult> {
  const { bin, args } = options
  const kubeconfig = typeof options.kubeconfig === 'string'
    ? options.kubeconfig
    : options.kubeconfig?.join(delimiter)
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (kubeconfig !== undefined && kubeconfig !== '') env.KUBECONFIG = kubeconfig
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
  return new Promise<KubectlResult>((resolve, reject) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const child = spawn(bin, [...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    const settle = (action: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      action()
    }
    const stop = (error: Error): void => {
      settle(() => {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
        reject(error)
      })
    }
    const onAbort = (): void => { stop(new Error('kubectl invocation cancelled')) }
    child.stdout.on('data', (chunk: Buffer) => { stdout.push(chunk) })
    child.stderr.on('data', (chunk: Buffer) => { stderr.push(chunk) })
    child.on('error', (error: NodeJS.ErrnoException) => {
      settle(() => {
        if (error.code === 'ENOENT') {
          reject(new KubeError('E_KUBECTL_NOT_FOUND', `kubectl executable '${bin}' could not be started; set the kubectlPath plugin setting`))
          return
        }
        reject(error)
      })
    })
    child.on('close', (code: number | null) => {
      settle(() => {
        resolve({
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
          code,
        })
      })
    })
    if (options.signal?.aborted === true) {
      stop(new Error('kubectl invocation cancelled'))
      return
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(() => {
      stop(new Error(`kubectl timed out after ${timeoutMs} ms`))
    }, timeoutMs)
    timer.unref?.()
  })
}