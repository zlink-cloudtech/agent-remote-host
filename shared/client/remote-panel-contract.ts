/**
 * The client-side contract between the remote shell (`dsh-remote-panel`) and
 * every capability package that contributes a page to it.
 *
 * This module is the single source of truth and is mirrored into each
 * consumer by `scripts/sync-shared.mjs` as a generated copy: the shell, and
 * every capability, import their own copy, so no package imports another
 * package's source (the repository's capability-independence rule).
 *
 * The value crossing the boundary is a cordis client service (`remoteShell`)
 * plus one React component per contributed tab. Both halves resolve React
 * from the browser module table, so the component crosses the bundle boundary
 * without a second React copy.
 *
 * @module dsh-web-shared/client/remote-panel-contract
 */
import type { ComponentType } from 'react'

/** Cordis client service name the shell publishes. */
export const DSH_REMOTE_SHELL_SERVICE = 'remoteShell'

/** Version of this contract; a consumer restates the number it was built against. */
export const DSH_REMOTE_SHELL_API_VERSION = 1

/** One first-level tab a capability contributes to the remote shell. */
export interface RemoteShellTab {
  /** Stable tab id (also the layout panel id suffix). */
  id: string
  /** Sort order among tabs; lower comes first. */
  order: number
  /**
   * Label resolved at render time, so a language switch is picked up without
   * remounting the panel.
   */
  label(): string
  /** The page rendered while this tab is active. */
  component: ComponentType
}

/** The face the shell publishes under {@link DSH_REMOTE_SHELL_SERVICE}. */
export interface RemoteShellService {
  /** Contract version this face implements. */
  readonly apiVersion: typeof DSH_REMOTE_SHELL_API_VERSION
  /**
   * Add one tab. A second registration with the same id replaces the first.
   * @param tab - the contribution.
   * @returns disposer removing the tab.
   */
  register(tab: RemoteShellTab): () => void
}
