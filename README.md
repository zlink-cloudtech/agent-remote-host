# dsh-remote · SSH & Kubernetes Operations for DeepSeek Harness (DSH)

English | [中文](README.zh.md)

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

<p align="center">
  <strong>Remote operations inside the DSH Web GUI: one sidebar entry, SSH and Kubernetes tabs, matching agent tools</strong><br>
  <em>Host inventory · Persistent SSH pool · Web terminal · SFTP · Port forwarding · Cluster execution · Kubeconfig context switching</em>
</p>

A plugin family for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) that gives the Web GUI and the
Agent a shared remote-operations surface. Install one aggregate bundle to get a single **Remote** sidebar
entry with an **SSH** tab (host management, persistent connections, browser terminal, file transfer,
tunnels, cluster execution) and a **K8s** tab (register kubeconfigs, activate one cluster, switch its
context safely). Each capability is an independently installable package, and nothing here patches DSH
core source code.

The same SSH and Kubernetes engines also ship as host-independent **core** packages and power a standalone
command-line app, [`remote-host`](packages/cli/remote-host), which needs no DSH.

## Packages

The repository has three layers: **core** packages hold the domain logic and know nothing about DSH;
**DSH plugins** and the **CLI** are apps built on them.

| Package | Role |
| --- | --- |
| [`@zlink-cloudtech/ssh-core`](packages/core/ssh-core) | Core: SSH host store, connection pool, exec, PTY, SFTP, tunnels and cluster execution |
| [`@zlink-cloudtech/kube-core`](packages/core/kube-core) | Core: kubeconfig cluster registry, merged view, guarded context switch and activation |
| [`@zlink-cloudtech/remote-core`](packages/core/remote-core) | Core: owner-only atomic file writes and `~` expansion shared by the cores and apps |
| [`@zlink-cloudtech/dsh-remote`](packages/dsh/dsh-remote) | Aggregate bundle: installs the shell plus SSH and Kubernetes in one command. It has no runtime logic of its own — one patch and three dependencies |
| [`@zlink-cloudtech/dsh-remote-panel`](packages/dsh/dsh-remote-panel) | The shell: the `Remote` sidebar entry and the first-level `SSH \| K8s` tab bar. Capabilities contribute their pages through the client service `remoteShell` |
| [`@zlink-cloudtech/dsh-ssh`](packages/dsh/dsh-ssh) | SSH: host store, persistent connection pool, xterm.js terminal, SFTP transfer, port-forwarding tunnels, cluster execution and six `ssh_*` agent tools |
| [`@zlink-cloudtech/dsh-kube`](packages/dsh/dsh-kube) | Kubernetes: kubeconfig cluster registry, terminal activation, merged `current-context` view, fidelity context switch with backup, verification and undo, plus the read-only `kube_list_contexts` tool |
| [`@zlink-cloudtech/remote-host`](packages/cli/remote-host) | CLI: `remote-host ssh …` and `remote-host kube …` over the same cores, with its own data directory |

Version is single-sourced from [`VERSION`](VERSION); every `package.json` must match it, enforced by
`pnpm version:check`.

## Installation

Requirements:

- DSH `>=0.2.3-alpha.3` with the `dsh` CLI on `PATH`
- Node.js `^24.22.3 || >=26.13.1`
- For `link:` installs only: pnpm `12.23.0` and a checkout prepared with `pnpm install && pnpm -r build`
- For the K8s tab: a `kubectl` binary (configurable via the plugin's `kubectlPath` setting)

### One install (recommended)

From npm:

```sh
dsh plugin --profile web add @zlink-cloudtech/dsh-remote@latest
```

From a local checkout:

```sh
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote
```

Restart `dsh web`: the sidebar shows a single **Remote** entry with the `SSH` and `K8s` tabs. Remove the
whole family with:

```sh
dsh plugin --profile web remove @zlink-cloudtech/dsh-remote
```

> [!NOTE]
> A `link:` install only creates symlinks; it does not install the linked packages' dependencies. Prepare
> the checkout with `pnpm install && pnpm -r build` first.

### Standalone installs (optional)

Each capability package can still be installed on its own, and may coexist with the aggregate bundle:

```sh
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-ssh
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-kube
```

A capability keeps its own sidebar entry until the shell is installed; the shell then merges it into the
**Remote** entry and restores it if the shell is unloaded. Aggregate rows use a `remote-*` id namespace while
standalone rows keep their own ids, and a single-instance guard (`mountOnce`) keeps exactly one live
instance per package — so no route, tool, settings namespace or prompt section is registered twice.

## SSH capability

| Feature | What it does |
| --- | --- |
| Host management | CRUD, search and connection test; copy an existing host's non-secret fields into the add form; group by environment / tag with per-group batch test; import `~/.ssh/config` (including `Include`, `ProxyJump`, `ProxyCommand` and `ForwardAgent`); key, password and ssh-agent auth; managed keys tracked by path and passphrase without reading private-key contents |
| Persistent pool | One long-lived connection per host, 30-minute idle disconnect, automatic reconnect (up to 3 attempts); jump hosts and bastion `ProxyCommand` transports supported |
| Web terminal | xterm.js over a Host-side PTY, auto-sizing, multiple tabs per panel and per host; background tabs stay alive in the Host, detach on tab switch and reattach by session id with scrollback replay |
| File transfer | SFTP upload with browser file picker and NDJSON progress, download with progress and browser save, remote directory browsing |
| Port forwarding | Local forwarding tunnels that listen on `127.0.0.1` only, with list and stop |
| Cluster execution | One command across many hosts, filtered by alias / environment / tag, default concurrency 8 |
| Agent tools | `ssh_list`, `ssh_exec`, `ssh_upload`, `ssh_download`, `ssh_tunnel`, `ssh_cluster`; the GUI and the Agent share one host configuration |

Details: [`packages/dsh/dsh-ssh/README.md`](packages/dsh/dsh-ssh/README.md).

## Kubernetes capability

| Feature | What it does |
| --- | --- |
| Cluster registry | Name plus 1–8 kubeconfig files or directories, stored as paths only in `$DSH_HOME/dsh-kube.json` (0600), never as credentials or file content |
| Terminal activation | One active cluster at a time. Activation projects the merged `KUBECONFIG` onto the DSH Host environment (`exportToHost`, on by default) and `$DSH_HOME/dsh-kube.active`; an optional one-time terminal hook wires the same state into zsh `.zshenv`, bash `.bashrc` or fish `config.fish`. Activation never writes startup files itself |
| Current context | Read from `kubectl config view` for the active cluster, with the exact file a switch would write |
| Safe switch | Requires explicit confirmation; checks a file snapshot, writes a 0600 backup, textually replaces only the top-level `current-context` line (comments and unknown fields survive), validates the candidate with kubectl, atomically renames, reads back and restores the backup on any mismatch. Undo restores the newest backup under the same guards |
| Agent tool | `kube_list_contexts` is read-only. No tool creates clusters or switches contexts — those stay human actions in the GUI |

The plugin never contacts a cluster API: it only reads and edits kubeconfig files through `kubectl config`.
Details: [`packages/dsh/dsh-kube/README.md`](packages/dsh/dsh-kube/README.md).

## Command line

```sh
npm install -g @zlink-cloudtech/remote-host
remote-host ssh import                       # Host blocks from ~/.ssh/config
remote-host ssh exec web uptime              # exits with the remote exit code
remote-host ssh cluster --env staging df -h
eval "$(remote-host kube activate prod)"
remote-host kube use staging
```

The CLI keeps its data in `~/.remote-host` (or `--home` / `$REMOTE_HOST_HOME`) and never touches
`$DSH_HOME`. It covers execution and read-only commands plus `ssh import`; hosts and clusters are edited
in its JSON files. Details: [`packages/cli/remote-host/README.md`](packages/cli/remote-host/README.md).

## How it works

- **Core and apps.** Engines and stores live in `packages/core/*` with no DSH dependency; every file
  location comes from the app. DSH plugins (`packages/dsh/*`) and the CLI (`packages/cli/*`) are thin apps on
  top. `pnpm check:layers` enforces the direction: cores depend on nothing app-level, the CLI depends on cores
  only, and capabilities never depend on each other.
- **One capability, one plugin.** Every capability plugin ships a host half (Node: routes, tools, cordis
  service over its core) and a client half (GUI panel, locale, settings binding). Plugins never import each
  other; runtime reuse goes through the `dshSsh` / `dshKube` services, and the shell is only navigation.
- **The shell stays optional.** A capability registers its own sidebar entry first and stands it down when
  `remoteShell` appears; unloading the shell restores it. Registration failures only log a warning — they
  never throw and take the GUI down.
- **DSH plumbing is generated.** Loopback / connection admission, HTTP bodies, the mount guard, the panel
  contract and telemetry live in [`shared/`](shared). `scripts/sync-shared.mjs` generates copies
  into each package before build / typecheck / test; the copies are ignored by git and rebuilt as needed.
- **One lifecycle.** The master switch, routes, tools, prompt section and published service are mounted and
  withdrawn together in `sync()`, so disabling the plugin releases every dependent's inject scope.

## Repository layout

```text
packages/
  core/
    remote-core/      domain-free plumbing (private atomic writes, ~ expansion)
    ssh-core/         SSH engine and host store
    kube-core/        kubeconfig context engine and cluster registry
  dsh/
    dsh-remote/       aggregate bundle (one patch + three dependencies, no runtime logic)
    dsh-remote-panel/ remote shell (sidebar entry + tabs)
    dsh-ssh/          SSH plugin (host + client halves over ssh-core)
    dsh-kube/         Kubernetes plugin (host + client halves over kube-core)
  cli/
    remote-host/      the remote-host command-line app
shared/               DSH plugin plumbing and the client build preset (single source of truth)
scripts/              sync-shared, version, bundle and layer checks
.agents/notes/        PRDs and design records for features
```

## Development

```sh
pnpm install
pnpm lint                # typecheck + generated-copy / version / bundle / layer checks (CI lint job)
pnpm -r typecheck
pnpm -r test
pnpm build               # whole-repo sync-shared, then pnpm -r build
pnpm sync-shared:check   # generated copies match shared/ and are git-ignored
pnpm version:check       # every package version matches VERSION
pnpm check:bundle        # aggregate dependencies / row ids / engines are aligned
pnpm check:layers        # core / dsh / cli dependency and import direction
```

Single package: `pnpm --filter @zlink-cloudtech/<package> <test|typecheck|build>`. Edit shared logic only in
`shared/`, then rebuild; never edit or commit the generated copies.

> [!NOTE]
> The real-sshd SFTP tests start `/usr/sbin/sshd`. Inside the DSH sandbox on macOS the sshd sandbox
> initialization is refused (`sandbox_init: Operation not permitted`), so those tests need host-level
> privileges; CI pins a macOS runner and checks for `/usr/sbin/sshd` before running them.

## Versioning and release

`VERSION` is the only source: the root and all package manifests must match it.
`pnpm version:release <major|minor|patch|x.y.z>` re-validates consistency first, rewrites the version
files, commits only those files (`chore: release vX.Y.Z`) and creates an annotated tag `vX.Y.Z`. It does
not push and does not auto-rollback.

Pushing the tag runs the Release workflow: it verifies tag = `VERSION`, builds, publishes every package
whose version is not yet on npm (`NPM_TOKEN` with publish rights for the `@zlink-cloudtech` scope), and
creates a GitHub Release. Pull requests and `main` pushes run lint → build → test.

## Security notes

> [!WARNING]
> Passwords and key passphrases are stored in plain text in `$DSH_HOME/dsh-ssh.json` (directory 0700, file
> 0600, atomic writes) — the same trust model as ssh-skill. They are never sent to the browser, logged or
> echoed.

- `/api/dsh-ssh/*`, `/api/dsh-kube/*` and the terminal WebSocket upgrade admit requests approved by the
  DSH Host `connection` service, or fall back to strict loopback with same-origin checks. Forwarding
  headers alone never grant access. Remote access relies on DSH's own `--trusted-host` configuration.
- `proxyCommand` is a shell command executed by the DSH Host process with its privileges — the same trust
  `ssh(1)` gives that line in `~/.ssh/config`. Only the user's 0600 store can define it; the agent never
  sees the command text and cannot create or edit hosts.
- Agent forwarding (`forwardAgent`) is opt-in per host and off by default: once enabled, the remote host can
  authenticate as this machine with your local keys. If no local agent endpoint resolves, the connection
  fails instead of silently forwarding nothing.
- `ssh_upload` / `ssh_download` read and write arbitrary local paths with Host-process privileges (not
  through the bash sandbox), and exec / cluster output is returned verbatim — an `env` may bring remote
  secrets into the conversation.
- Kubeconfig files, tokens, certificates and exec-plugin arguments never enter the store, logs, service
  face or agent output. Only paths, the activation record and the profile path are stored; backups are
  credential-bearing copies (0700 / 0600) and are treated as such.
- Switching `current-context` changes what every terminal using that kubeconfig talks to, which is why it
  always requires human confirmation, a backup, verification and undo.
- The agent can only operate on hosts and clusters already configured in the GUI, and cannot create or
  modify remote objects or credentials.

## Known limitations

- Rebuilding a plugin only refreshes the browser half; restart `dsh web` to load host-half changes.
- A `link:` install needs the checkout prepared with `pnpm install && pnpm -r build`; the aggregate bundle
  resolves its capabilities from its own directory.
- Publishing to npm requires every workspace package to be published (the plugins depend on the cores);
  `workspace:^` ranges are rewritten by `pnpm publish`.
- The K8s tab needs `kubectl`, never auto-discovers `~/.kube/config`, and deliberately cannot browse or
  operate cluster resources.
- The K8s terminal hook targets one startup file at a time (zsh / bash / fish); Windows and PowerShell only
  get the Host environment projection.

## Documentation

- Package READMEs: [SSH](packages/dsh/dsh-ssh/README.md), [Kubernetes](packages/dsh/dsh-kube/README.md),
  [shell](packages/dsh/dsh-remote-panel/README.md), [aggregate bundle](packages/dsh/dsh-remote/README.md),
  [CLI](packages/cli/remote-host/README.md), [ssh-core](packages/core/ssh-core/README.md),
  [kube-core](packages/core/kube-core/README.md), [remote-core](packages/core/remote-core/README.md)
- Repository conventions and architecture invariants: [AGENTS.md](AGENTS.md)
- Feature requirements and design records: [.agents/notes/](.agents/notes/)

## License

MIT