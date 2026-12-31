# @zlink-cloudtech/ssh-core

[English](README.md) | 中文

[`dsh-ssh`](../../dsh/dsh-ssh) 插件与 [`remote-host`](../../cli/remote-host) CLI 背后的 SSH 引擎：主机存储，
支持跳板机、`ProxyCommand` 与 agent 转发的 [ssh2](https://github.com/mscdex/ssh2) 持久连接池，命令执行、
PTY shell、SFTP 传输、本地端口转发与集群执行。不依赖 DSH，也不含 HTTP、终端 UI 或 Agent 工具代码。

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

| 导出 | 作用 |
| --- | --- |
| `HostStore(path, sshConfigPath?)` | 一个保存主机与受管密钥的 JSON 文件，以 0600 原子写入。路径必填，由应用决定。`importFromSshConfig()` 读取 `~/.ssh/config`（或 `sshConfigPath`），支持 `Include`、`ProxyJump`、`ProxyCommand` 与 `ForwardAgent` |
| `SshEngine(store, options?)` | `exec`、`cluster`、`openShell`、`upload`、`download`、`ls`、`startTunnel` / `listTunnels` / `stopTunnel`、`test`、`dropAlias`、`dispose`。每台主机一条池化连接，空闲 30 分钟断开，断线最多重连 3 次 |
| `@zlink-cloudtech/ssh-core/protocol` | 纯类型的领域结构（`SshHostEntry`、`SshHostSummary`、`ExecResult` 等），供浏览器 bundle 使用 |

## 安全模型

- 存储文件明文保存密码与密钥口令（仅属主可读）；不要把它的路径或内容写进日志。
- `SshHostSummary` 不含凭据、私钥路径或 agent 路径。其中的 `proxyCommand` 原文是本机 shell 命令，
  应用对 Agent 与机器输出要投影掉它。
- 隧道只监听 `127.0.0.1`。解析不出本机 agent 端点时 agent 转发直接报错。
- 断线重连可能重放非幂等命令；命令输出原样返回。
- 删除主机或修改连接字段后调用 `dropAlias`，避免复用旧连接。

## 许可证

MIT
