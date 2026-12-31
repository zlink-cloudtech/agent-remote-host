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
| Terminal activation | One cluster at a time is **active**. Activation writes the merged value to `$DSH_HOME/dsh-kube.active` (0600, one plain-text line) and sets the DSH Host process `KUBECONFIG` (`exportToHost`, on by default), so the next DSH agent shell call and new DSH terminals inherit it immediately; **no shell startup file is written**. An optional one-time terminal hook wires the same state file into zsh `.zshenv` / bash `.bashrc` / fish `config.fish`, so new shells outside DSH (including non-interactive `zsh -c`) pick it up too |
| Merged view | Paths are expanded, directories scanned for `*.yaml/*.yml/*.conf/*.kubeconfig`, deduplicated by real path; the merged value is projected onto the DSH Host `KUBECONFIG`, the state file and the terminal hook, and the kubectl child process uses it too |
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

## How activation takes effect

DSH's bash tool runs `bash -c`: neither interactive nor a login shell, so it reads no rc file; it
inherits the DSH Host process's `process.env`. Activation therefore projects the merged
`KUBECONFIG` onto three places:

1. **DSH Host environment**: the plugin sets the Host's `KUBECONFIG` (`exportToHost`, on by
default). The next bash tool call, new DSH terminals and new MCP processes inherit it; deactivate
or turn the switch off to restore the original value (if someone else changed it meanwhile, it
only warns and does not overwrite).
2. **State file** `$DSH_HOME/dsh-kube.active`: one plain-text merged value, written atomically
with 0600. The hook only reads it and never `source`s it.
3. **One-time terminal hook** (optional, installed separately): a managed block in zsh
`~/.zshenv` (or `$ZDOTDIR/.zshenv`), bash `~/.bashrc` or fish `config.fish` that reads the state
file and exports `KUBECONFIG` when the value changed. Non-interactive zsh reads `.zshenv`, so
`zsh -c` works; non-interactive bash only reads `$BASH_ENV`, point it at `.bashrc` yourself.
Already-open interactive shells update at the next prompt.

Activation and deactivation only touch the state file and the Host environment; they never write a
shell profile. Only installing, updating or removing the hook (or migrating a legacy
`export KUBECONFIG` block) writes a startup file. Legacy `shell-profile` records stay readable and
the panel offers to migrate them.

## Security model

- Only kubeconfig **paths**, the profile path and the activation record are stored; tokens,
  certificates, exec plugin arguments and file content never enter the store, logs, agent output
  or the `dshKube` service.
- No network access: `config view` and `config use-context` are local. Nothing here executes an
  exec credential plugin.
- Activation sets the DSH Host `KUBECONFIG` and writes the state file; agent shells can therefore
  see kubeconfig paths and run kubectl directly. The plugin still adds no write tool and tool
  output / the service face stay path-free. The terminal hook is written to a startup file only
  when you explicitly click install (target `shellProfilePath` or auto-detected; 0600 backup and
  stale-file check first); the plugin never writes a startup file on load, disable or uninstall.
- Writing `current-context` changes what terminals using that kubeconfig talk to. That is why a
  switch always requires an explicit confirmation, a backup, a read-back check and an undo.
- `/api/dsh-kube/*` admits requests accepted by the Host `connection` decision or by strict
  loopback; forwarding headers alone never grant access.
- Backups are credential-bearing copies: directory 0700, files 0600, ten per cluster, and never
  echoed into logs, errors or conversations. Profile backups live in
  `$DSH_HOME/kube-profile-backups/` (three kept) and are treated the same way.

## Known limits

- Requires a `kubectl` binary (configurable through the plugin's `kubectlPath` setting).
- Only `current-context` (in the active kubeconfig) and dsh-kube's own projections (state file,
  managed hook block) are ever written; contexts, clusters and users are read-only.
- A cluster must be activated before its context can be switched; switching clusters replaces the
  state file and Host env directly, no deactivation needed.
- The Host environment only affects children spawned afterwards: an already-running persistent
  bash tool session, already-open DSH terminals and already-started MCP processes do not refresh.
- The terminal hook supports one target file at a time, auto-detected as zsh (`.zshenv`) / bash
  (`.bashrc`) / fish (`config.fish`); override with `shellProfilePath`. Windows/PowerShell only
  gets the Host env projection; the hook reports unsupported.
- Non-interactive bash does not read `.bashrc`, only `$BASH_ENV`; set `BASH_ENV=~/.bashrc`
  yourself.
- The state file path inside the hook is fixed at install time; after `DSH_HOME` changes or a hook
  version bump the status shows "needs an update" and reinstalling replaces the block.
- A later `KUBECONFIG` assignment in the hook file still wins in interactive shells; the install
  dialog warns about existing `KUBECONFIG` lines.
- Multiple DSH homes sharing one hook file overwrite each other's hook block; state files are per
  DSH_HOME.
- Deactivate and remove the terminal hook before uninstalling: the plugin does not rewrite a
  startup file on unload.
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
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote

### This package alone
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-kube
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
