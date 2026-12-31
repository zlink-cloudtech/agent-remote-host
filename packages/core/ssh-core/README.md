# @zlink-cloudtech/ssh-core

English | [中文](README.zh.md)

The SSH engine behind the [`dsh-ssh`](../../dsh/dsh-ssh) plugin and the [`remote-host`](../../cli/remote-host)
CLI: a host store, a persistent [ssh2](https://github.com/mscdex/ssh2) connection pool with jump hosts,
`ProxyCommand` and agent forwarding, command execution, PTY shells, SFTP transfers, local port-forward
tunnels and cluster execution. It has no DSH dependency and no HTTP, terminal UI or agent-tool code.

```ts
import { HostStore, SshEngine } from '@zlink-cloudtech/ssh-core'

const store = new HostStore('/path/chosen/by/the/app/ssh.json')
const engine = new SshEngine(store)
try {
  const result = await engine.exec('web', 'uptime')
  console.log(result.exitCode, result.stdout)
} finally {
  engine.dispose()
}
```

| Export | What it does |
| --- | --- |
| `HostStore(path, sshConfigPath?)` | One JSON file of hosts and managed keys, written atomically with mode 0600. The path is required: the app picks it. `importFromSshConfig()` reads `~/.ssh/config` (or `sshConfigPath`) including `Include`, `ProxyJump`, `ProxyCommand` and `ForwardAgent` |
| `SshEngine(store, options?)` | `exec`, `cluster`, `openShell`, `upload`, `download`, `ls`, `startTunnel` / `listTunnels` / `stopTunnel`, `test`, `dropAlias`, `dispose`. One pooled connection per host, 30-minute idle disconnect, up to 3 reconnect attempts |
| `@zlink-cloudtech/ssh-core/protocol` | Type-only domain shapes (`SshHostEntry`, `SshHostSummary`, `ExecResult`, …) for browser bundles |

## Security model

- The store keeps passwords and key passphrases in plain text (owner-only file); never log its path or contents.
- `SshHostSummary` carries no credential, key path or agent path. Its `proxyCommand` text is a local shell
  command, so apps hide it from agents and machine output.
- Tunnels listen on `127.0.0.1` only. Agent forwarding fails if no local agent endpoint resolves.
- A reconnect may replay a non-idempotent command; command output is returned verbatim.
- Call `dropAlias` after deleting a host or changing its connection fields so no old connection is reused.

## License

MIT
