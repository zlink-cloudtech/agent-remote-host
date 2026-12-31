# remote-host · SSH & kubeconfig from the command line

English | [中文](README.zh.md)

A standalone command-line app over [`ssh-core`](../../core/ssh-core) and [`kube-core`](../../core/kube-core):
run commands, move files, forward ports and run cluster-wide on configured SSH hosts, and read or switch
kubeconfig contexts with backup and verification. It shares the engines of the DSH plugins but needs no
DSH, and keeps its own data.

## Install

```sh
npm install -g @zlink-cloudtech/remote-host
remote-host --help
```

Requires Node.js `^24.22.3 || >=26.13.1`. The `kube` commands need `kubectl` (set `REMOTE_HOST_KUBECTL`
to use a specific binary).

## Data directory

Everything lives in one owner-only directory, chosen in this order:

1. `--home <dir>`
2. `$REMOTE_HOST_HOME`
3. `~/.remote-host`

| File | Contents |
| --- | --- |
| `ssh.json` | SSH hosts (0600). Passwords and passphrases are stored in plain text, as in the DSH plugin |
| `kube.json` | Registered clusters: names and kubeconfig paths only |
| `kube.active` | The active cluster's merged `KUBECONFIG` value, one line |
| `kube-backups/` | Kubeconfig backups taken before each context switch (0700 / 0600) |

The CLI never reads or writes the DSH plugin's `$DSH_HOME/dsh-*.json`. To reuse hosts you configured in
the DSH GUI, copy `$DSH_HOME/dsh-ssh.json` to `<data dir>/ssh.json` (same format); copy
`dsh-kube.json` to `kube.json` the same way.

## SSH

| Command | What it does |
| --- | --- |
| `ssh list [query]` | List hosts (alias, target, auth, environment, tags) |
| `ssh exec <alias> <command…> [--timeout ms]` | Run one command; stdout / stderr pass through and the remote exit code becomes the process exit code |
| `ssh upload <alias> <local> <remote> [-r]` | Copy a file, or a directory tree with `-r`, to the host |
| `ssh download <alias> <remote> <local>` | Copy one remote file to this machine |
| `ssh tunnel <alias> --remote-port N [--remote-host H] [--local-port N]` | Forward `127.0.0.1:<local-port>` to the remote side until Ctrl-C |
| `ssh cluster <command…> (--aliases a,b \| --env E \| --tags t1,t2) [--max-workers N] [--timeout ms]` | Run on every matching host; at least one selector is required |
| `ssh import [--from path]` | Import `Host` blocks from `~/.ssh/config` (or `path`), including `Include`, `ProxyJump`, `ProxyCommand` and `ForwardAgent` |

Everything after `<alias>` (for `exec`) or after the options (for `cluster`) is the remote command, taken
verbatim, so `remote-host ssh exec web ls -la` runs `ls -la`. Put CLI options before the command.

There are no commands to add or edit hosts. Import them, or edit `ssh.json` by hand:

```json
{
  "version": 1,
  "hosts": [
    {
      "alias": "web",
      "host": "10.0.0.5",
      "port": 22,
      "user": "deploy",
      "auth": { "kind": "key", "keyPath": "~/.ssh/id_ed25519" },
      "proxyJump": [],
      "tags": ["web"],
      "environment": "staging"
    }
  ]
}
```

`auth.kind` is `key` (with `keyPath` and optional `passphrase`), `password` (with `password`) or `agent`
(optional `agentPath`, default `SSH_AUTH_SOCK`). Optional fields: `proxyCommand` (not together with
`proxyJump`), `forwardAgent`, `description`, `location`. Keep the file at mode 0600.

## Kubernetes

| Command | What it does |
| --- | --- |
| `kube list` | List registered clusters; `*` marks the active one |
| `kube contexts [cluster]` | List the contexts of a cluster (default: the active one) |
| `kube activate <cluster>` | Make one cluster active, write `kube.active` and print `export KUBECONFIG=…` |
| `kube deactivate` | Clear the active cluster and print `unset KUBECONFIG` |
| `kube use <context> [--cluster C]` | Switch `current-context` of the active cluster |

Clusters are matched by id or name. A child process cannot change its parent shell, so activation only
prints the line; apply it with `eval "$(remote-host kube activate prod)"`. The CLI never edits shell
startup files.

`kube use` follows the same guarded sequence as the DSH plugin: idempotence check, target check, a 0600
backup, a textual edit of only the top-level `current-context` line, validation with kubectl, atomic
rename and a read-back that restores the backup on mismatch. Only the active cluster can be switched.

Register clusters by editing `kube.json`:

```json
{
  "version": 1,
  "clusters": [
    { "id": "prod", "name": "prod", "kubeconfigPaths": ["~/.kube/prod.yaml"], "description": "production" }
  ]
}
```

`kubeconfigPaths` takes 1–8 files or directories (directories contribute their `*.yaml`, `*.yml`,
`*.conf` and `*.kubeconfig` files in name order). The CLI never contacts a cluster API.

## Global options and exit codes

`--home <dir>` and `--json` (machine-readable output, no credentials) work before the group or after the
subcommand. `-h, --help` works before the group or right after the group or subcommand name, so a `-h` in a
remote command still reaches the remote side. `--version` prints the version.

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | The operation failed; kube errors carry their stable code, e.g. `[E_CLUSTER_NOT_ACTIVE]` |
| 2 | Usage error |
| remote code | `ssh exec` passes the remote exit code through |
| 124 | `ssh exec` timed out |
| 255 | `ssh exec` could not connect or authenticate |

## Security notes

- `ssh.json` holds credentials in plain text; it is written atomically with mode 0600 in a 0700 directory.
- `exec` and `cluster` output is printed verbatim and may contain remote secrets.
- `upload` / `download` read and write local paths with your user's permissions.
- `proxyCommand` lines run as local shell commands, the same trust `ssh(1)` gives `~/.ssh/config`.
- Tunnels listen on `127.0.0.1` only.

## License

MIT