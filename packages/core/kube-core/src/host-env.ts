/**
 * The Host `process.env` projection of the active cluster: `KUBECONFIG` is
 * set on the live environment so every child the Host spawns next (agent
 * bash calls, terminals, MCP servers) inherits the merged view without any
 * shell profile being read. The plugin remembers the original value and only
 * restores it while the variable still holds the value it wrote itself.
 *
 * @module @zlink-cloudtech/kube-core/host-env
 */

/** Apply/restore `KUBECONFIG` on one environment object. */
export class HostEnv {
  private readonly env: NodeJS.ProcessEnv
  private captured = false
  private original: string | undefined
  private lastApplied: string | undefined

  /** @param env - the environment object to mutate (the Host's `process.env`). */
  constructor(env: NodeJS.ProcessEnv) {
    this.env = env
  }

  /** Whether the plugin currently owns the environment value. */
  get applied(): boolean {
    return this.lastApplied !== undefined && this.env.KUBECONFIG === this.lastApplied
  }

  /** Set `KUBECONFIG` to the active merged value, remembering the original once. */
  apply(value: string): void {
    if (!this.captured) {
      this.captured = true
      this.original = this.env.KUBECONFIG
    }
    this.env.KUBECONFIG = value
    this.lastApplied = value
  }

  /**
   * Undo {@link apply}. When someone else changed `KUBECONFIG` since, only
   * warn: the user's newer value must not be overwritten.
   */
  restore(): void {
    if (!this.captured) return
    const current = this.env.KUBECONFIG
    if (this.lastApplied !== undefined && current === this.lastApplied) {
      if (this.original === undefined) delete this.env.KUBECONFIG
      else this.env.KUBECONFIG = this.original
    } else if (this.lastApplied !== undefined && current !== this.lastApplied) {
      console.warn('[kube-core] KUBECONFIG was changed by someone else; leaving it as is')
    }
    this.captured = false
    this.original = undefined
    this.lastApplied = undefined
  }
}