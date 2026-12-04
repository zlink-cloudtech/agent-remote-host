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
  <em>Cluster registry · Merged KUBECONFIG view · Current use-context · Fidelity context switch with backup and undo</em>
</p>

A Kubernetes **context switchboard** for the DSH Web GUI. It does not browse or operate your
clusters: register the kubeconfig files you already use, see which context is active, switch it
with one confirmed action — then open your own terminal and `kubectl` is already pointed at the
new context. Every operation is local: reading and switching a context never contacts an API
server and never triggers an exec credential plugin.

## Capabilities

| Capability | Description |
| --- | --- |
| Cluster registry | Name + 1–8 kubeconfig paths (files or directories). Stored in `$DSH_HOME/dsh-kube.json` (0600, atomic write). Only paths are stored — never credentials or kubeconfig content |
| Merged view | Paths are expanded, directories scanned for `*.yaml/*.yml/*.conf/*.kubeconfig`, deduplicated by real path, and joined into one `KUBECONFIG` for the child process only (your shell environment is never modified) |
| Current context | Reads `kubectl config view -o json` and shows the merged `current-context` plus the file a switch would write (the first file of the merge) |
| Context list | Every context with its cluster, user and default namespace, with the active one marked |
| Apply | One confirmed action writes `current-context`. Before writing: snapshot check (refuse to overwrite a file changed outside), backup, then a **fidelity** edit that replaces only the `current-context` line — comments and unknown fields survive |
| Verification | The candidate file is written to a temporary file and validated with `kubectl config current-context` + `kubectl config view` before the atomic rename; the merged view is read back afterwards, and any failure restores the backup |
| Undo | Restores the newest backup of the written file with the same snapshot check and read-back |
| Agent tool | `kube_list_contexts` (read-only): registered clusters, their contexts and the active one. No write tool exists — switching a context changes the user's global environment and stays a human action |
| Sibling service | `dshKube` (`DSH_KUBE_API_VERSION = 1`) exposes `clusters.list/find`, `contexts(id)` and `useContext(id, name)`; no paths, file content or credentials cross it |

The plugin is one tab of the shared **remote** panel (see `@zlink-cloudtech/dsh-remote-panel`);
installed alone it falls back to its own sidebar entry.

## Why a fidelity writer

`kubectl config use-context` parses the whole file into a struct, changes one field and serializes
it back. That loses comments and silently drops top-level keys the schema does not know (verified
against kubectl 1.33.9). This plugin therefore edits the file textually, validates the result with
kubectl, and atomically replaces the file — the rest of the file stays byte-identical.

## Security model

- Only kubeconfig **paths** are stored; tokens, certificates, exec plugin arguments and file
  content never enter the store, logs, agent output or the `dshKube` service.
- No network access: `config view` and `config use-context` are local. Nothing here executes an
  exec credential plugin.
- Writing `current-context` changes what every terminal on this machine talks to. That is why a
  correction always requires an explicit confirmation, a backup, a read-back check and an undo.
- `/api/dsh-kube/*` admits requests accepted by the Host `connection` decision or by strict
  loopback; forwarding headers alone never grant access.
- Backups are credential-bearing copies: directory 0700, files 0600, ten per cluster, and never
  echoed into logs, errors or conversations.

## Known limits

- Requires a `kubectl` binary (configurable through the plugin's `kubectlPath` setting).
- Only `current-context` is ever written; contexts, clusters and users are read-only.
- Snapshot guards compare modification time, size and SHA-256; a change made between the read and
  the write is refused with `E_STALE_FILE` instead of being overwritten.
- `kubectl` must be able to parse the file; an unparsable kubeconfig is reported verbatim and the
  switch is disabled for that cluster.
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
