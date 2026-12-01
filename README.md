# dsh-remote

给 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) 补齐**远端能力**的插件仓库：
Web GUI 面板与 Agent 工具共用的 SSH / Kubernetes 操作面。

每个远端能力是一个独立、可单独安装的 cordis 插件包；跨包复用的 Host 设施集中在
`shared/`，由 `scripts/sync-shared.mjs` 同步为各包内的生成副本。

## 能力包

| 包 | 能力 | 状态 |
| --- | --- | --- |
| [`@zlink-cloudtech/dsh-ssh`](packages/dsh-ssh) | 主机管理、持久 SSH 连接池、Web 终端、SFTP 传输、端口转发、集群执行，以及 `ssh_*` Agent 工具 | 已实现（0.4.22） |
| `@zlink-cloudtech/dsh-kube` | 基于 kubeconfig 的多集群操作（context 为操作单位） | 规划中 |
| `@zlink-cloudtech/dsh-remote-core` | 按需提取的公共包 | 尚未创建 |

安装（以 SSH 为例）：

```sh
dsh plugin --profile web add link:$(pwd)/packages/dsh-ssh
```

安装后重启 `dsh web`，侧边栏出现「SSH」入口。

## 仓库结构

```
packages/            每个远端能力一个包
  dsh-ssh/           现有能力包（含 host / client 双半区）
  dsh-kube/          规划中的 Kubernetes 能力
shared/              Host 侧共享源码与 client 构建预设（唯一事实源）
scripts/             sync-shared.mjs 等仓库脚本
```

## 开发

```sh
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm -r build
pnpm sync-shared:check   # 校验各包内的生成副本与 shared/ 一致
```

真实 sshd 的 SFTP 测试会启动 `/usr/sbin/sshd`；在 DSH 沙箱内跑测试时，macOS 的
sshd 沙箱初始化会被拒绝（`sandbox_init: Operation not permitted`），这类测试需要
以宿主完整权限运行。

## 约定

仓库级架构、安全纪律与新增能力包的清单见 [AGENTS.md](AGENTS.md)。
包内更具体的约定见各包的 `AGENTS.md` 与双语 README。

## License

MIT
