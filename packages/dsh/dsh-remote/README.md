# dsh-remote · One Install for the Remote Shell and Its Capabilities

English | [中文](README.zh.md)

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

The distribution bundle for the remote operations family. It carries no runtime logic at all —
a patch file and three dependencies — and exists so the whole family installs with one command
instead of three:

| Package | What it adds |
| --- | --- |
| [`@zlink-cloudtech/dsh-remote-panel`](../dsh-remote-panel) | The remote shell: one sidebar entry and the `SSH \| K8s` tab bar |
| [`@zlink-cloudtech/dsh-ssh`](../dsh-ssh) | SSH: host store, connection pool, web terminal, SFTP, tunnels, `ssh_*` tools |
| [`@zlink-cloudtech/dsh-kube`](../dsh-kube) | Kubernetes: kubeconfig context registration and switching, `kube_list_contexts` |

## Install

A linked checkout must be prepared first — `link:` only creates a symlink and does not install the
linked package's own dependencies:

```sh
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote
```

Then restart `dsh web`: the sidebar shows the single **Remote** entry with the `SSH` and `K8s`
tabs. Removing the bundle removes all three rows and the entry with it:

```sh
dsh plugin --profile web remove @zlink-cloudtech/dsh-remote
```

## Rows it inserts

| Row id | Package |
| --- | --- |
| `remote-shell` | `@zlink-cloudtech/dsh-remote-panel` |
| `remote-ssh` | `@zlink-cloudtech/dsh-ssh` |
| `remote-kube` | `@zlink-cloudtech/dsh-kube` |

The ids are a stable contract (profile patches address rows by id), and they are namespaced on
purpose. Each capability package inserts its own row id (`remote-panel`, `ssh`, `kube`) when it is
installed on its own.

## Standalone installs still work, and they can coexist

The three capabilities remain independently installable. This bundle and a standalone install of a
capability package may be present at once: the aggregate rows and the standalone rows have distinct
ids, and the shared single-instance guard (`mountOnce`) keeps exactly one live instance of each
package, so no route, tool, settings namespace or system-prompt section is registered twice.

Two consequences:

- The same package name is bound to the first bundle (in `dsh.profile.bundles` order) that inserts
  and declares it, so both rows load that bundle copy. Neither install breaks; you simply see the
  rows of both bundles on the Plugins page.
- Removing either bundle leaves the other working, and a queued mount takes over without a restart.

## What it does not do

- No host half beyond `export {}`, no client half (`dsh.client`), no configuration schema, no
  sidebar entry of its own: the shell owns the entry, the capabilities own the logic.
- No version of its own: like every package in this repository it takes the version from the root
  `VERSION` file, checked by `pnpm version:check` and bumped by `pnpm version:release`.

## Known limitations

- A `link:` install needs the checkout prepared with `pnpm install && pnpm -r build`; the bundle
  resolves its capabilities from its own directory.
- Registry distribution needs the three capability packages published first; the `workspace:^`
  ranges are rewritten by `pnpm publish`.
- The rows are inserted as one bundle layer; a profile patch that wants to change a single
  capability row addresses the aggregate id (`remote-ssh`), not the standalone one (`ssh`).

## License

MIT
