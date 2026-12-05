# dsh-kube · Kubeconfig Context Manager for DeepSeek Harness (DSH)

English | [中文](README.zh.md)

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-kube?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

<p align="center">
  <strong>See and switch the active kubeconfig context from the DSH Web GUI</strong><br>
  <em>Cluster registry · Terminal activation · Merged KUBECONFIG view · Fidelity context switch with backup and undo</em>
</p>

A Kubernetes **context switchboard** for the DSH Web GUI. It does not browse or operate your
clusters: register the kubeconfig files you already use, **activate one cluster in your terminal**,
then switch its context with one confirmed action — your terminal's `kubectl` already points at
the new context. Every operation is local: reading and switching a context never contacts an API
server and never triggers an exec credential plugin.

## Capabilities

| Capability | Description |
| --- | --- |
| Cluster registry | Name + 1–8 kubeconfig paths (files or directories). Stored in `$DSH_HOME/dsh-kube.json` (0600, atomic write). Only paths are stored — never credentials or kubeconfig content |
| File status | The detail page lists every resolved kubeconfig file with a status column (readable / missing / unreadable / empty directory) and marks the write target; the cluster dot shows activation, not file health |
| Terminal activation | One cluster at a time is **active**. `shell-profile` activation appends one managed `export KUBECONFIG=...` block to `shellProfilePath` (auto-detected zsh/bash/fish profile) after a backup and a snapshot check; `manual` activation records the intent without writing a file. Open a new terminal or `source` the profile to apply it |
| Merged view | Paths are expanded, directories scanned for `*.yaml/*.yml/*.conf/*.kubeconfig`, deduplicated by real path, and joined into one `KUBECONFIG` for the child process only (your shell environment is never modified) |
| Current context | Reads `kubectl config view -o json` for the **active** cluster and shows its merged `current-context` plus the file a switch would write (the first file of the merge); inactive clusters are browse-only |
| Context list | Every context with its cluster, user and default namespace, with the active one marked |
| Apply | One confirmed action writes `current-context` of the active cluster. Before writing: snapshot check (refuse to overwrite a file changed outside), backup, then a **fidelity** edit that replaces only the `current-context` line — comments and unknown fields survive |
| Verification | The candidate file is written to a temporary file and validated with `kubectl config current-context` + `kubectl config view` before the atomic rename; the merged view is read back afterwards, and any failure restores the backup |
| Undo | Restores the newest backup of the written file with the same snapshot check and read-back |
| Agent tool | `kube_list_contexts` (read-only): registered clusters, their contexts, an `active` flag and the active cluster's current context. No write or activation tool exists — both stay human actions in the GUI |
| Sibling service | `dshKube` (`DSH_KUBE_API_VERSION = 2`) exposes `clusters.list/find` (with `active`), `contexts(id)` and `useContext(id, name)`; no paths, profile data, file content or credentials cross it |

The plugin is one tab of the shared **remote** panel (see `@zlink-cloudtech/dsh-remote-panel`);
installed alone it falls back to its own sidebar entry.

## Why a fidelity writer

`kubectl config use-context` parses the whole file into a struct, changes one field and serializes
it back. That loses comments and silently drops top-level keys the schema does not know (verified
against kubectl 1.33.9). This plugin therefore edits the file textually, validates the result with
kubectl, and atomically replaces the file — the rest of the file stays byte-identical.

## Why the shell profile

DSH has no built-in terminal, so the only way to make a kubeconfig the one your terminal uses is
to set `KUBECONFIG` in the shell startup file. Activation is that explicit side effect: one
confirmed click appends a managed block at EOF (after a backup and an external-change check),
overriding earlier `KUBECONFIG` lines until you deactivate. `manual` activation is the escape
hatch for platforms without an auto-writable profile, for users who manage `KUBECONFIG`
themselves, and for the future built-in terminal — the activation state is independent of the
profile write.

## Security model

- Only kubeconfig **paths**, the profile path and the activation record are stored; tokens,
  certificates, exec plugin arguments and file content never enter the store, logs, agent output
  or the `dshKube` service.
- No network access: `config view` and `config use-context` are local. Nothing here executes an
  exec credential plugin.
- Activation edits the shell profile you point it at (`shellProfilePath`, auto-detected by default)
  and only appends/removes one managed block. It requires an explicit confirmation, a 0600 backup,
  and a stale-file check; the plugin never writes the profile on load, disable or uninstall.
- Writing `current-context` changes what terminals using that kubeconfig talk to. That is why a
  switch always requires an explicit confirmation, a backup, a read-back check and an undo.
- `/api/dsh-kube/*` admits requests accepted by the Host `connection` decision or by strict
  loopback; forwarding headers alone never grant access.
- Backups are credential-bearing copies: directory 0700, files 0600, ten per cluster, and never
  echoed into logs, errors or conversations. Profile backups live in
  `$DSH_HOME/kube-profile-backups/` (three kept) and are treated the same way.

## Known limits

- Requires a `kubectl` binary (configurable through the plugin's `kubectlPath` setting).
- Only `current-context` (in the active kubeconfig) and the managed activation block (in the
  profile) are ever written; contexts, clusters and users are read-only.
- A cluster must be activated before its context can be switched. Activating another cluster in
  the same profile replaces the block; moving to a different profile requires deactivating first.
- One profile at a time; zsh, bash and fish are auto-detected. Windows/PowerShell and
  self-managed `KUBECONFIG` setups use `manual` activation (the dialog shows the command).
- Activation needs a new terminal or `source`; already-open terminals keep their old
  `KUBECONFIG`. Context switches after activation affect those terminals immediately.
- The block is appended at EOF. A later line or sourced file that sets `KUBECONFIG` can still
  override it; the panel cannot see those. Keep the block last.
- Multiple DSH homes sharing one profile overwrite each other's activation; the older instance
  reports activation drift.
- Deactivating before uninstalling is recommended: the plugin deliberately does not rewrite the
  profile on unload, so an installed block remains until you remove it in the panel.
- Snapshot guards compare modification time, size and SHA-256; a change made between the read and
  the write is refused with `E_STALE_FILE` instead of being overwritten.
- `kubectl` must be able to parse the file; an unparsable kubeconfig is reported verbatim and the
  switch is disabled for that cluster.
- Rebuilding the plugin only refreshes the browser half. Restart `dsh web` to load host changes;
  until then the panel reports the missing host endpoint as a stale build ("restart DSH") instead of
  claiming the plugin is disabled.
- No automatic discovery of `~/.kube/config`; register the paths explicitly.

## Install

Part of the remote family. Install the aggregate bundle to get the shell and both capabilities at
once, or this package alone:

```sh
### Aggregate (recommended): shell + SSH + K8s in one install
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh-remote

### This package alone
dsh plugin --profile web add link:$(pwd)/packages/dsh-kube
```

Restart `dsh web`; the `K8s` tab appears in the remote panel. Install
`@zlink-cloudtech/dsh-remote-panel` as well to share the SSH panel entry. The aggregate and a
standalone install may coexist: distinct row ids, one live mount per package.

## Development

```sh
pnpm --filter @zlink-cloudtech/dsh-kube test
pnpm --filter @zlink-cloudtech/dsh-kube typecheck
pnpm --filter @zlink-cloudtech/dsh-kube build
```
