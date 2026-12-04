# dsh-remote

给 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) 补齐**远端能力**的插件仓库：
Web GUI 面板与 Agent 工具共用的 SSH / Kubernetes 操作面。

每个远端能力是一个独立、可单独安装的 cordis 插件包；跨包复用的 Host 设施集中在
`shared/`，由 `scripts/sync-shared.mjs` 生成到各包内（生成副本不入库，构建前自动
重建）。

## 能力包

| 包 | 能力 | 状态 |
| --- | --- | --- |
| [`@zlink-cloudtech/dsh-remote-panel`](packages/dsh-remote-panel) | 远程 UI 壳：唯一侧边栏入口 + 一级标签 SSH \| K8s，能力包通过客户端服务 `remoteShell` 贡献页面 | 已实现 |
| [`@zlink-cloudtech/dsh-ssh`](packages/dsh-ssh) | 主机管理、持久 SSH 连接池、Web 终端、SFTP 传输、端口转发、集群执行，以及 `ssh_*` Agent 工具 | 已实现 |
| [`@zlink-cloudtech/dsh-kube`](packages/dsh-kube) | kubeconfig context 管理：集群登记、当前 `use-context`、保真切换（备份 + 回读校验 + 撤销），`kube_list_contexts`（只读） | 已实现 |
| `@zlink-cloudtech/dsh-remote-core` | 按需提取的公共包 | 尚未创建 |

版本以根目录 [VERSION](./VERSION) 为唯一来源，根 `package.json` 与各包 `package.json`
必须与它一致，由 `pnpm version:check` 校验。

安装（以 SSH 为例）：

```sh
dsh plugin --profile web add link:$(pwd)/packages/dsh-ssh
```

安装后重启 `dsh web`：装了 `dsh-remote-panel` 时侧边栏是统一的「远程」入口，一级标签
`SSH` / `K8s` 由能力包提供；只装能力包时它回退到自己原来的入口。

## 仓库结构

```
packages/            每个远端能力一个包
  dsh-remote-panel/  远程 UI 壳（入口 + 一级标签，client 为主）
  dsh-ssh/           SSH 能力包（host / client 双半区）
  dsh-kube/          Kubernetes context 管理（host / client 双半区）
shared/              Host 侧共享源码与 client 构建预设（唯一事实源）
scripts/             sync-shared.mjs 等仓库脚本
```

## 开发

```sh
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm -r build
pnpm sync-shared:check   # 校验生成副本与 shared/ 一致，且均被 .gitignore 忽略
pnpm version:check       # 校验各包版本与根 VERSION 一致
```

`shared/**` 是唯一事实源：各包 `src/` 下的生成副本被 .gitignore 忽略，`build` /
`typecheck` / `test` 入口会先按包重建，干净 clone 无需手工准备；改共享逻辑只改
`shared/`，然后重跑 `pnpm build`（或 `pnpm sync-shared`）。

真实 sshd 的 SFTP 测试会启动 `/usr/sbin/sshd`；在 DSH 沙箱内跑测试时，macOS 的
sshd 沙箱初始化会被拒绝（`sandbox_init: Operation not permitted`），这类测试需要
以宿主完整权限运行。

## 版本与发布

根目录 `VERSION` 是本仓库唯一的版本源：根 `package.json` 与每个
`packages/*/package.json` 必须与它一致。脚本按 `packages/*` 自动发现，新增能力包无需登记。

```sh
pnpm version:check                     # 一致则退出 0，否则列出漂移文件
pnpm version:release patch             # patch | minor | major
pnpm version:release 1.2.3             # 直接指定目标版本（必须大于当前版本）
pnpm version:release --dry-run patch   # 只打印计划，不写文件、不动 git
pnpm version:release --no-git patch    # 只改版本文件，不提交、不打 tag
```

`version:release` 先复用同一套一致性校验（不一致直接失败，绝不自动修复），再改写
`VERSION` 与所有 `package.json`，然后只提交这些版本文件（`chore: release vX.Y.Z`）
并打 annotated tag `vX.Y.Z`。脚本**不 push**，也**不自动回滚**部分完成的步骤；
`git push --follow-tags` 由人执行。

## 约定

仓库级架构、安全纪律与新增能力包的清单见 [AGENTS.md](AGENTS.md)。
包内更具体的约定见各包的 `AGENTS.md` 与双语 README。

## License

MIT
