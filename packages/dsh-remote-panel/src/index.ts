/**
 * dsh-remote-panel — host half.
 *
 * The remote shell is a browser-only composition surface: it owns the single
 * sidebar entry and the first-level SSH | K8s tab bar, and the capability
 * packages contribute their pages to it through the client service
 * `remoteShell`. Nothing on the host side backs that surface — no routes, no
 * tools, no store and no service face — so this half exists only so the
 * bundle patch can mount the package exactly like every other entry.
 *
 * Everything the user sees lives in the browser half (`./client`), which is
 * built separately by tsdown.
 *
 * @module @zlink-cloudtech/dsh-remote-panel
 */

/** Stable cordis plugin name (matches the bundle patch row id). */
export const name = 'remote-panel'

/**
 * Host-half entry: intentionally empty.
 *
 * The shell holds no host logic — the sidebar row, the tab bar and the
 * contributed pages are all client surfaces, and the capability packages keep
 * their own host halves. Keeping this a no-op means the package stays a normal
 * two-half plugin and the patch row needs no special case. It still must exist:
 * an apply-less plugin would make the loader treat the row as a foreign module.
 */
export function apply(): void {}
