/**
 * Vitest resolve aliases for the three DSH 0.2.3-alpha.3+ `immediately`
 * dynamic Client packages (`ui-slots`, `ui-primitives`, `ui-dockkit`).
 *
 * In 0.2.3-alpha.3 (`#9451`), those package roots export only an empty Node
 * Host `apply()` stub and their `./client` export is a browser-only
 * `window.__ModuleLoader__.load(...)` closure bundle with no ESM named exports.
 * Node/jsdom tests that value-import `SlotCore` or React primitives therefore
 * alias both the bare package root and `/client` to the published
 * `./src/client/index.ts` source entry (matching DSH's own upgrade guide
 * `client-packages-dynamic-plugins`).
 * @module dsh-web/shared/vitest-client-aliases
 */

/**
 * Resolve conditions that point workspace core packages (`packages/core/*`)
 * at their TypeScript sources through the `source` export condition, so
 * app-layer tests run against core sources without a prior core build. The
 * remaining entries restate Vite's server defaults, which an explicit
 * `conditions` list would otherwise replace.
 */
export const CORE_SOURCE_CONDITIONS = ['source', 'module', 'node', 'development|production']

/** Shared Vite/Vitest resolve aliases for dynamic DSH client packages. */
export const DSH_DYNAMIC_CLIENT_ALIASES = [
  {
    find: /^@deepseek-ai\/dsh-client-ui-(slots|primitives|dockkit)(?:\/client)?$/,
    replacement: '@deepseek-ai/dsh-client-ui-$1/src/client/index.ts',
  },
]
