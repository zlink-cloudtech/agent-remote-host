# remote-host · 命令行下的 SSH 与 kubeconfig

[English](README.md) | 中文

基于 [`ssh-core`](../../core/ssh-core) 与 [`kube-core`](../../core/kube-core) 的独立命令行应用：在配置好的
SSH 主机上执行命令、传输文件、端口转发与集群执行，并以备份和校验的方式读取或切换 kubeconfig context。
它与 DSH 插件共用同一套引擎，但不需要 DSH，数据也各自独立。

## 安装

```sh
npm install -g @zlink-cloudtech/remote-host
remote-host --help
```

需要 Node.js `^24.22.3 || >=26.13.1`。`kube` 命令需要 `kubectl`（用 `REMOTE_HOST_KUBECTL` 指定具体的
可执行文件）。

## 数据目录

所有数据放在一个仅属主可访问的目录里，按以下顺序确定：

1. `--home <dir>`
2. `$REMOTE_HOST_HOME`
3. `~/.remote-host`

| 文件 | 内容 |
| --- | --- |
| `ssh.json` | SSH 主机（0600）。密码与口令明文保存，与 DSH 插件相同 |
| `kube.json` | 登记的集群：只有名称与 kubeconfig 路径 |
| `kube.active` | 激活集群合并后的 `KUBECONFIG` 值，一行 |
| `kube-backups/` | 每次切换 context 前的 kubeconfig 备份（0700 / 0600） |

CLI 从不读写 DSH 插件的 `$DSH_HOME/dsh-*.json`。想复用在 DSH GUI 里配好的主机，把
`$DSH_HOME/dsh-ssh.json` 复制为 `<数据目录>/ssh.json`（格式相同）；`dsh-kube.json` 同理复制为
`kube.json`。

## SSH

| 命令 | 作用 |
| --- | --- |
| `ssh list [query]` | 列出主机（别名、目标、认证方式、环境、标签） |
| `ssh exec <alias> <command…> [--timeout ms]` | 执行一条命令；stdout / stderr 原样输出，远端退出码即进程退出码 |
| `ssh upload <alias> <local> <remote> [-r]` | 上传文件，或用 `-r` 上传目录树 |
| `ssh download <alias> <remote> <local>` | 下载一个远端文件到本机 |
| `ssh tunnel <alias> --remote-port N [--remote-host H] [--local-port N]` | 把 `127.0.0.1:<local-port>` 转发到远端，按 Ctrl-C 结束 |
| `ssh cluster <command…> (--aliases a,b \| --env E \| --tags t1,t2) [--max-workers N] [--timeout ms]` | 在所有匹配的主机上执行；至少要一个筛选条件 |
| `ssh import [--from path]` | 从 `~/.ssh/config`（或 `path`）导入 `Host` 块，支持 `Include`、`ProxyJump`、`ProxyCommand` 与 `ForwardAgent` |

`exec` 的 `<alias>` 之后、`cluster` 的选项之后的所有内容都原样作为远端命令，所以
`remote-host ssh exec web ls -la` 执行的是 `ls -la`。CLI 自己的选项放在命令之前。

没有增删改主机的命令。用导入，或手工编辑 `ssh.json`：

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

`auth.kind` 取 `key`（带 `keyPath` 与可选 `passphrase`）、`password`（带 `password`）或 `agent`（可选
`agentPath`，默认 `SSH_AUTH_SOCK`）。可选字段：`proxyCommand`（不能与 `proxyJump` 同用）、
`forwardAgent`、`description`、`location`。文件权限保持 0600。

## Kubernetes

| 命令 | 作用 |
| --- | --- |
| `kube list` | 列出登记的集群；`*` 标记激活集群 |
| `kube contexts [cluster]` | 列出某个集群的 context（默认激活集群） |
| `kube activate <cluster>` | 激活一个集群，写 `kube.active` 并打印 `export KUBECONFIG=…` |
| `kube deactivate` | 取消激活并打印 `unset KUBECONFIG` |
| `kube use <context> [--cluster C]` | 切换激活集群的 `current-context` |

集群按 id 或名称匹配。子进程改不了父 shell 的环境，所以激活只打印那一行，用
`eval "$(remote-host kube activate prod)"` 生效。CLI 从不修改 shell 启动文件。

`kube use` 与 DSH 插件走同一套受保护的流程：幂等检查、目标校验、0600 备份、只按文本替换顶层
`current-context` 一行、用 kubectl 校验、原子 rename，回读不一致时用备份恢复。只能切换激活集群。

编辑 `kube.json` 登记集群：

```json
{
  "version": 1,
  "clusters": [
    { "id": "prod", "name": "prod", "kubeconfigPaths": ["~/.kube/prod.yaml"], "description": "production" }
  ]
}
```

`kubeconfigPaths` 填 1–8 个文件或目录（目录按文件名顺序收录其中的 `*.yaml`、`*.yml`、`*.conf`、
`*.kubeconfig`）。CLI 从不访问集群 API。

## 全局选项与退出码

`--home <dir>` 与 `--json`（机器可读输出，不含凭据）可放在分组之前或子命令之后。`-h, --help` 放在
分组之前，或紧跟分组名、子命令名时生效，所以远端命令里的 `-h` 仍会原样传给远端。`--version` 打印版本。

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 1 | 操作失败；kube 错误带稳定错误码，如 `[E_CLUSTER_NOT_ACTIVE]` |
| 2 | 用法错误 |
| 远端退出码 | `ssh exec` 透传远端退出码 |
| 124 | `ssh exec` 超时 |
| 255 | `ssh exec` 无法连接或认证失败 |

## 安全说明

- `ssh.json` 明文保存凭据；以 0600 原子写入，所在目录为 0700。
- `exec` 与 `cluster` 的输出原样打印，可能带回远端的密钥。
- `upload` / `download` 以当前用户权限读写本机路径。
- `proxyCommand` 作为本机 shell 命令执行，信任模型与 `ssh(1)` 对待 `~/.ssh/config` 相同。
- 隧道只监听 `127.0.0.1`。

## 许可证

MIT