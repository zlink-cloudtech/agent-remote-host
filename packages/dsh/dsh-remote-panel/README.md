# dsh-remote-panel · One Entry for Every Remote Capability in the DSH Web GUI

English | [中文](README.zh.md)

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote-panel?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

The remote operations **shell** of the DSH Web GUI: one sidebar entry (`Remote`) and a first-level
tab bar that capability plugins contribute their pages to. `dsh-ssh` contributes `SSH`;
`dsh-kube` contributes `K8s`. The shell has no host logic — it owns navigation, not capability.

## How a capability contributes

The shell publishes the cordis client service `remoteShell` (`DSH_REMOTE_SHELL_API_VERSION = 1`):

```ts
ctx.inject(['remoteShell'], scope => {
  const dispose = scope.remoteShell.register({
    id: 'kube',
    order: 20,
    label: () => tt('entry.label'),
    component: () => <KubePanel />,
  })
  scope.effect(() => () => { dispose() }, 'dsh-kube: remote shell tab')
})
```

Both halves resolve React from the browser module table, so a page crosses the bundle boundary
without a second React copy. The contract lives in
`shared/client/remote-panel-contract.ts` and is mirrored into each package as a generated copy —
no package imports another package's source.

Tabs are sorted by `order`, and a second registration with the same `id` replaces the first.
Disposing a contribution removes its tab; if it was active, the shell falls back to the first tab.

## Fallback (why capabilities stay independent)

A capability registers its own sidebar entry first and stands it down only when `remoteShell`
appears. Installing `dsh-ssh` or `dsh-kube` alone therefore still yields a working panel; installing
the shell merges them into one entry. Unloading the shell restores each capability's own entry.

## Behaviour

- One sidebar row, order 40, label `Remote`.
- Header with the panel title and a back-to-conversation control.
- First-level tab bar (`role="tablist"`, `data-dsh-part="kind-tab-bar"`) whose labels are resolved
  on every render, so a language switch is picked up without a remount.
- The active tab and panel state live in the shell controller: leaving the panel for another
  sidebar page and coming back keeps the tab.
- An empty state when no capability is installed; registration failures are logged, never thrown.

## Install

Part of the remote family. Install the aggregate bundle to get this shell and both capabilities
at once, or this package alone:

```sh
### Aggregate (recommended): shell + SSH + K8s in one install
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote

### This package alone
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote-panel
```

The two installs may coexist: the aggregate inserts namespaced row ids (`remote-*`) and a
single-instance guard keeps one live mount per package.

## Development

```sh
pnpm --filter @zlink-cloudtech/dsh-remote-panel test
pnpm --filter @zlink-cloudtech/dsh-remote-panel typecheck
pnpm --filter @zlink-cloudtech/dsh-remote-panel build
```
