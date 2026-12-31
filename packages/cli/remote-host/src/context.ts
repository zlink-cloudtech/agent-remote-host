/**
 * Per-invocation wiring: the data directory and the I/O the commands use.
 * @module @zlink-cloudtech/remote-host/context
 */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { expandHome } from '@zlink-cloudtech/remote-core'

/** Environment variable that overrides the data directory. */
export const HOME_ENV = 'REMOTE_HOST_HOME'

/** Data directory name under the user's home. */
export const DEFAULT_HOME_NAME = '.remote-host'

/** SSH host store file name inside the data directory. */
export const SSH_STORE_NAME = 'ssh.json'

/** Global options as given before the group (`--home`, `--json`). */
export interface GlobalOptions {
  /** `--home` value, when given. */
  home?: string
  /** `--json` was given. */
  json: boolean
}

/** Options every command uses once its own arguments are parsed. */
export interface CommonOptions {
  /** Absolute data directory. */
  dataDir: string
  /** Emit JSON instead of text. */
  json: boolean
}

/**
 * Merge global options given before the group with the ones a subcommand
 * parsed after it (the later `--home` wins; `--json` anywhere counts).
 */
export function resolveCommon(global: GlobalOptions, values: Record<string, string | boolean>, env: NodeJS.ProcessEnv): CommonOptions {
  const home = typeof values.home === 'string' ? values.home : global.home
  return { dataDir: resolveDataDir(home, env), json: global.json || values.json === true }
}

/** What a command writes to and reads from; tests pass their own. */
export interface CliIo {
  /** Normal output. */
  stdout(text: string): void
  /** Diagnostics and remote stderr. */
  stderr(text: string): void
  /** Environment the data directory and defaults are read from. */
  env: NodeJS.ProcessEnv
  /** Resolves when a long-running command (tunnel) should stop. */
  waitForStop(): Promise<void>
}

/**
 * Resolve the data directory: `--home`, then `$REMOTE_HOST_HOME`, then
 * `~/.remote-host`. A leading `~` expands; a relative path resolves against
 * the working directory. It never falls back to DSH_HOME: the CLI and the
 * DSH plugin keep separate data on purpose.
 * @param flag - the `--home` value, when given.
 * @param env - environment to read the override from.
 * @param home - user home (test seam).
 * @returns the absolute data directory.
 */
export function resolveDataDir(flag: string | undefined, env: NodeJS.ProcessEnv, home: string = homedir()): string {
  const raw = flag ?? env[HOME_ENV]
  if (raw === undefined || raw.trim() === '') return join(home, DEFAULT_HOME_NAME)
  const expanded = expandHome(raw.trim(), home)
  return isAbsolute(expanded) ? expanded : resolve(expanded)
}
