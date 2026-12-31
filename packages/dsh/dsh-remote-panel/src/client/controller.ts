/**
 * Remote shell controller: the one owner of the shell view state.
 *
 * The layout mounts the shell's keyed `main` page only while the sidebar row
 * is selected, so component-local state would reset the first-level tab on
 * every panel switch. The active kind and the contributed tab set live here
 * instead, and the sidebar row, the shell page and every capability package
 * read the same cached snapshot through `subscribe` / `getSnapshot` (the
 * `useSyncExternalStore` contract).
 *
 * Framework-free on purpose: the only structural dependency is the layout
 * face it asks to select the panel (task-board controller precedent), so the
 * pure state transitions unit-test without React or a DOM.
 *
 * @module @zlink-cloudtech/dsh-remote-panel/client
 */
import type { RemoteShellTab } from './contract.ts'

/** Stable id shared by the sidebar row and the keyed main page. */
export const REMOTE_PANEL_ID = 'remote'

/** First-level kinds the shell understands; a contribution uses one as its tab id. */
export type RemoteKind = 'ssh' | 'kube'

/** The tab the shell shows before any contribution registered (SSH, the older surface). */
const DEFAULT_KIND: RemoteKind = 'ssh'

/** Immutable controller snapshot for UI subscriptions. */
export interface RemoteShellSnapshot {
  /** Whether the center column currently shows the remote shell. */
  panelOpen: boolean
  /** The contributed tab id the shell is showing. */
  activeKind: string
  /** Every contributed tab, sorted by `order` then registration order. */
  tabs: readonly RemoteShellTab[]
}

/**
 * The layout's panel-navigation face: selecting the panel is the layout's
 * business, and this is the one call that asks for it (null returns the
 * column to the conversation). Optional, so a shell-less composition keeps
 * the pure state transitions testable.
 */
export interface RemotePanelNavigationFace {
  /** Select this panel, or null to hand the column back to the conversation. */
  select(panelId: string | null): void
}

/** Controller dependencies. */
export interface RemoteShellControllerDeps {
  /** Layout panel selection; absent keeps the controller state-only. */
  panel?: RemotePanelNavigationFace
}

/**
 * Copy the contributed tabs in display order. `Array#sort` is stable, so two
 * tabs that declare the same order keep the order they registered in.
 * @param tabs - the tabs to order.
 * @returns a new array; the input is never mutated.
 */
function orderTabs(tabs: readonly RemoteShellTab[]): readonly RemoteShellTab[] {
  return [...tabs].sort((a, b) => a.order - b.order)
}

/** The panel state owner the sidebar row and the shell page both read. */
export class RemoteShellController {
  private panelOpen = false
  private activeKind: string = DEFAULT_KIND
  private tabs: readonly RemoteShellTab[] = []
  private listeners = new Set<() => void>()
  /** Cached so getSnapshot is referentially stable between changes. */
  private snapshot: RemoteShellSnapshot = {
    panelOpen: false,
    activeKind: DEFAULT_KIND,
    tabs: [],
  }

  constructor(private readonly deps: RemoteShellControllerDeps = {}) {}

  getSnapshot(): RemoteShellSnapshot {
    return this.snapshot
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  /**
   * Show the panel. The layout owns which panel the column renders, so the
   * state flip and the selection travel together; the selection is requested
   * after the snapshot flips, so a subscriber never observes "open" while the
   * shell still shows the conversation.
   */
  open(): void {
    if (this.panelOpen) return
    this.panelOpen = true
    this.commit()
    this.selectPanel(REMOTE_PANEL_ID)
  }

  /** Return the column to the conversation, asking the layout explicitly. */
  close(): void {
    if (!this.panelOpen) return
    this.panelOpen = false
    this.commit()
    this.selectPanel(null)
  }

  /** Flip the panel between open and closed. */
  toggle(): void {
    if (this.panelOpen) this.close()
    else this.open()
  }

  /**
   * Reflect a selection made outside this controller (the user clicked another
   * sidebar row, or the layout dropped the panel id).
   * @param panelId - the layout's current panel id, or null for the conversation.
   */
  syncPanelSelection(panelId: string | null): void {
    const open = panelId === REMOTE_PANEL_ID
    if (open === this.panelOpen) return
    this.panelOpen = open
    this.commit()
  }

  /**
   * Switch the first-level tab. Every other piece of view state is kept, and
   * an unknown id is accepted as-is: a contribution may still be registering
   * its page, and the page falls back to the first already-contributed tab
   * until it arrives.
   * @param kind - the contributed tab id to show.
   */
  setActiveKind(kind: string): void {
    if (this.activeKind === kind) return
    this.activeKind = kind
    this.commit()
  }

  /**
   * Replace the whole contributed tab set (registration, build reload). The
   * active kind is deliberately preserved when it is missing from the new set:
   * a bundle rebuild disposes and re-registers every tab in a row, and that
   * must not silently move the user to another tab.
   * @param tabs - every tab the shell should show.
   */
  setTabs(tabs: readonly RemoteShellTab[]): void {
    this.tabs = orderTabs(tabs)
    this.commit()
  }

  /**
   * Add one contribution, replacing a tab that declared the same id.
   * @param tab - the contribution to add.
   */
  addTab(tab: RemoteShellTab): void {
    this.setTabs([...this.tabs.filter(existing => existing.id !== tab.id), tab])
  }

  /**
   * Remove one contribution. Releasing the tab the shell is showing moves the
   * selection to the first tab that remains (the empty state takes over when
   * none does).
   * @param id - the tab id to remove.
   * @param expected - when given, remove only while this exact contribution is
   *   still the registered one; a disposer from a replaced registration must not
   *   tear down its successor.
   */
  removeTab(id: string, expected?: RemoteShellTab): void {
    const current = this.tabs.find(tab => tab.id === id)
    if (current === undefined) return
    if (expected !== undefined && current !== expected) return
    const remaining = this.tabs.filter(tab => tab.id !== id)
    this.tabs = remaining
    if (this.activeKind === id) {
      const next = remaining[0]
      if (next !== undefined) this.activeKind = next.id
    }
    this.commit()
  }

  /**
   * The tab the shell shows: the active kind, or the first contributed tab
   * while that kind has no page (its plugin is still loading, or was removed
   * without a replacement).
   * @returns the tab to render, or undefined when nothing was contributed.
   */
  activeTab(): RemoteShellTab | undefined {
    return this.tabs.find(tab => tab.id === this.activeKind) ?? this.tabs[0]
  }

  private commit(): void {
    this.snapshot = {
      panelOpen: this.panelOpen,
      activeKind: this.activeKind,
      tabs: this.tabs,
    }
    for (const fn of [...this.listeners]) fn()
  }

  /** Ask the layout to select a panel; a shell without the face is a no-op. */
  private selectPanel(panelId: string | null): void {
    try {
      this.deps.panel?.select(panelId)
    } catch {
      // The layout rejects a panel id whose main page is not registered yet,
      // and its service throws by contract before the layout root mounts. The
      // state flip above already stands; the next selection retries.
    }
  }
}
