# dsh-remote · DeepSeek Harness (DSH) 远程 SSH 与 Kubernetes 运维插件

[English](README.md) | 中文

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

<p align="center">
  <strong>DSH Web GUI 里的远程运维：一个侧边栏入口、SSH 与 Kubernetes 一级标签、配套 Agent 工具</strong><br>
  <em>主机管理 · 持久 SSH 连接池 · Web 终端 · SFTP · 端口转发 · 集群执行 · kubeconfig context 切换</em>
</p>

面向 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) 的插件家族：让 Web GUI 与
Agent 共用同一套远端操作面。装一个聚合包，侧边栏就只有一个 **远程** 入口，一级标签提供
**SSH**（主机管理、持久连接、浏览器终端、文件传输、隧道、集群执行）与 **K8s**（登记 kubeconfig、
激活一个集群、安全切换 context）。每个能力都是可单独安装的包，且全程不修改 DSH 官方源码。

同一套 SSH 与 Kubernetes 引擎也以与宿主无关的 **core** 包发布，并支撑一个不需要 DSH 的独立命令行应用
[`remote-host`](packages/cli/remote-host)。

## 包

仓库分三层：**core** 包承载领域逻辑，不认识 DSH；**DSH 插件**与 **CLI** 是建在 core 之上的应用。

| 包 | 角色 |
| --- | --- |
| [`@zlink-cloudtech/ssh-core`](packages/core/ssh-core) | core：SSH 主机存储、连接池、exec、PTY、SFTP、隧道与集群执行 |
| [`@zlink-cloudtech/kube-core`](packages/core/kube-core) | core：kubeconfig 集群登记、合并视图、受保护的 context 切换与激活 |
| [`@zlink-cloudtech/remote-core`](packages/core/remote-core) | core：各 core 与应用共用的私有文件原子写与 `~` 展开 |
| [`@zlink-cloudtech/dsh-remote`](packages/dsh/dsh-remote) | 聚合包：一次装齐壳、SSH 与 Kubernetes。它自身没有运行时逻辑——一份 patch 加三个依赖 |
| [`@zlink-cloudtech/dsh-remote-panel`](packages/dsh/dsh-remote-panel) | UI 壳：`远程` 侧边栏入口与一级 `SSH \| K8s` 标签栏；能力包通过客户端服务 `remoteShell` 贡献页面 |
| [`@zlink-cloudtech/dsh-ssh`](packages/dsh/dsh-ssh) | SSH：主机存储、持久连接池、xterm.js 终端、SFTP 传输、端口转发隧道、集群执行与六个 `ssh_*` Agent 工具 |
| [`@zlink-cloudtech/dsh-kube`](packages/dsh/dsh-kube) | Kubernetes：kubeconfig 集群登记、终端激活、合并后的 `current-context` 视图、带备份 / 校验 / 撤销的保真切换，以及只读的 `kube_list_contexts` 工具 |
| [`@zlink-cloudtech/remote-host`](packages/cli/remote-host) | CLI：基于同一套 core 的 `remote-host ssh …` 与 `remote-host kube …`，数据目录独立 |

版本以根目录 [`VERSION`](VERSION) 为唯一来源，各 `package.json` 必须与它一致，由
`pnpm version:check` 校验。

## 安装

前置条件：

- DSH `>=0.2.3-alpha.3`，`dsh` CLI 在 `PATH` 中
- Node.js `^24.22.3 || >=26.13.1`
- 仅 `link:` 安装需要 pnpm `12.23.0`，以及已执行 `pnpm install && pnpm -r build` 的仓库目录
- K8s 标签需要 `kubectl`（可在插件设置 `kubectlPath` 覆盖）

### 一次安装（推荐）

从 npm 安装：

```sh
dsh plugin --profile web add @zlink-cloudtech/dsh-remote@latest
```

从本地仓库安装：

```sh
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote
```

重启 `dsh web`：侧边栏只显示一个 **远程** 入口，一级标签为 `SSH` 与 `K8s`。整体卸载：

```sh
dsh plugin --profile web remove @zlink-cloudtech/dsh-remote
```

> [!NOTE]
> `link:` 安装只创建符号链接，不会安装被链接包自身的依赖；请先执行
> `pnpm install && pnpm -r build` 准备好仓库。

### 单独安装（可选）

每个能力包仍可独立安装，也可以与聚合包共存：

```sh
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-ssh
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-kube
```

只装能力包时，它保留自己的侧边栏入口；装上壳后自动合并到 **远程** 入口，壳卸载时各自恢复。
聚合行使用 `remote-*` 命名空间，单装行保留自己的 id；单实例守卫（`mountOnce`）保证每个包只有
一个活动实例，因此路由、工具、设置命名空间与提示词段都不会注册两份。

## SSH 能力

| 功能 | 说明 |
| --- | --- |
| 主机管理 | 增删改查、搜索、连接测试；新增时可从已有主机「复制自」套用非机密字段；按环境 / 标签分组折叠并在组内批量测试；导入 `~/.ssh/config`（含 `Include`、`ProxyJump`、`ProxyCommand`、`ForwardAgent`）；支持密钥 / 密码 / ssh-agent 认证；受管密钥只登记路径与口令，绝不读取私钥内容 |
| 持久连接池 | 每台主机复用长连接，空闲 30 分钟自动断开，断线自动重连（最多 3 次）；支持多级跳板机与堡垒机 `ProxyCommand` 传输 |
| Web 终端 | Host 侧 PTY + xterm.js，自适应尺寸，面板内多终端标签、同一主机可开多个；后台标签由 Host 保活，切走只 detach，切回按 session id reattach 并回放滚动缓冲 |
| 文件传输 | SFTP 上传（浏览器选文件、NDJSON 进度流）、下载（进度条 + 浏览器保存）、远程目录浏览 |
| 端口转发 | 仅监听 `127.0.0.1` 的本地转发隧道，支持列表 / 停止 |
| 集群执行 | 一条命令并发跑多台主机，按别名 / 环境 / 标签过滤，默认并发 8 |
| Agent 工具 | `ssh_list`、`ssh_exec`、`ssh_upload`、`ssh_download`、`ssh_tunnel`、`ssh_cluster`；GUI 与 Agent 共享同一份主机配置 |

细节见 [`packages/dsh/dsh-ssh/README.zh.md`](packages/dsh/dsh-ssh/README.zh.md)。

## Kubernetes 能力

| 功能 | 说明 |
| --- | --- |
| 集群登记 | 名称 + 1–8 个 kubeconfig 文件或目录，只在 `$DSH_HOME/dsh-kube.json`（0600）存路径，绝不存凭据或文件内容 |
| 终端激活 | 同一时刻只有一个激活集群。激活把合并后的 `KUBECONFIG` 投影到 DSH 宿主环境（`exportToHost`，默认开）与 `$DSH_HOME/dsh-kube.active`；可选的一次性终端钩子把同一状态接到 zsh `.zshenv`、bash `.bashrc` 或 fish `config.fish`。激活本身绝不写 shell 启动文件 |
| 当前 context | 对激活集群执行 `kubectl config view` 读取，并显示切换会写入的那个文件 |
| 安全切换 | 必须人工确认；先做文件快照校验、写 0600 备份，再只文本替换顶层 `current-context` 行（保留注释与未知字段），用 kubectl 校验候选文件、原子 rename、回读校验，任何不一致立即用备份回滚。撤销在同一保护下恢复最新备份 |
| Agent 工具 | `kube_list_contexts` 只读；没有创建集群或切换 context 的工具，切换只留在 GUI 由人操作 |

插件不访问集群 API：读取与切换都只走 `kubectl config`。
细节见 [`packages/dsh/dsh-kube/README.zh.md`](packages/dsh/dsh-kube/README.zh.md)。

## 命令行

```sh
npm install -g @zlink-cloudtech/remote-host
remote-host ssh import                       # 从 ~/.ssh/config 导入 Host 块
remote-host ssh exec web uptime              # 以远端退出码退出
remote-host ssh cluster --env staging df -h
eval "$(remote-host kube activate prod)"
remote-host kube use staging
```

CLI 的数据放在 `~/.remote-host`（或 `--home` / `$REMOTE_HOST_HOME`），从不触碰 `$DSH_HOME`。它覆盖
执行与只读类命令以及 `ssh import`；主机与集群在它的 JSON 文件里编辑。细节见
[`packages/cli/remote-host/README.zh.md`](packages/cli/remote-host/README.zh.md)。

## 工作原理

- **core 与应用。** 引擎与存储在 `packages/core/*`，不依赖 DSH，所有文件位置由应用传入。DSH 插件
  （`packages/dsh/*`）与 CLI（`packages/cli/*`）是其上的薄应用。`pnpm check:layers` 机检依赖方向：
  core 不依赖任何应用层，CLI 只依赖 core，能力之间互不依赖。
- **一个能力一个插件。** 每个能力插件都有宿主半区（Node：基于 core 的路由、工具、cordis 服务）与
  客户端半区（GUI 面板、locale、设置绑定）。插件之间禁止互相 import：运行期复用走 `dshSsh` /
  `dshKube` 服务，壳只负责导航。
- **壳保持可选。** 能力包先注册自己的侧边栏入口，`remoteShell` 出现时再撤下；壳卸载时恢复。注册
  失败只记 `console.warn`，绝不 throw 拖垮 GUI 启动。
- **DSH 共享设施由脚本生成。** loopback / connection 准入、HTTP body、挂载守卫、面板契约与遥测都在
  [`shared/`](shared)；`scripts/sync-shared.mjs` 在 build / typecheck / test 前生成到各包，生成副本
  被 git 忽略并按需重建。
- **单一生命周期。** 总开关、路由、工具、提示词段与服务面都在 `sync()` 里同批挂载、同批撤走，
  停用即释放依赖方的 inject 作用域。

## 仓库结构

```text
packages/
  core/
    remote-core/       领域无关设施（私有文件原子写、~ 展开）
    ssh-core/          SSH 引擎与主机存储
    kube-core/         kubeconfig context 引擎与集群登记
  dsh/
    dsh-remote/        聚合 bundle（一份 patch + 三个依赖，无运行时逻辑）
    dsh-remote-panel/  远程 UI 壳（侧边栏入口 + 一级标签）
    dsh-ssh/           SSH 插件（基于 ssh-core 的 host / client 双半区）
    dsh-kube/          Kubernetes 插件（基于 kube-core 的 host / client 双半区）
  cli/
    remote-host/       remote-host 命令行应用
shared/              DSH 插件共享源码与 client 构建预设（唯一事实源）
scripts/             sync-shared、版本、bundle 与分层校验脚本
.agents/notes/       需求 PRD 与设计记录
```

## 开发

```sh
pnpm install
pnpm lint                # typecheck + 生成副本 / 版本 / bundle / 分层校验（CI 的 lint job）
pnpm -r typecheck
pnpm -r test
pnpm build               # 先整仓 sync-shared，再 pnpm -r build
pnpm sync-shared:check   # 生成副本与 shared/ 一致，且均被 git 忽略
pnpm version:check       # 各包版本与 VERSION 一致
pnpm check:bundle        # 聚合包的依赖 / row id / engines 对齐
pnpm check:layers        # core / dsh / cli 的依赖与 import 方向
```

单包跑：`pnpm --filter @zlink-cloudtech/<包名> <test|typecheck|build>`。共享逻辑只改
`shared/` 后重跑构建，绝不手改或提交生成副本。

> [!NOTE]
> 真实 sshd 的 SFTP 测试会启动 `/usr/sbin/sshd`。在 DSH 沙箱内 macOS 的 sshd 沙箱初始化会被
> 拒绝（`sandbox_init: Operation not permitted`），这类测试需要宿主完整权限；CI 固定 macOS
> runner，并先检查 `/usr/sbin/sshd` 再执行。

## 版本与发布

`VERSION` 是唯一版本源：根与所有包的 manifest 必须与它一致。
`pnpm version:release <major|minor|patch|x.y.z>` 先复用同一套一致性校验，再改写版本文件，只提交
这些文件（`chore: release vX.Y.Z`）并打 annotated tag `vX.Y.Z`。脚本不 push，也不自动回滚。

推送 tag 会触发 Release workflow：校验 tag 与 `VERSION` 一致，构建，把 npm 上尚不存在的版本
逐包发布（`NPM_TOKEN` 需对 `@zlink-cloudtech` scope 有 publish 权限），最后创建 GitHub Release。
PR 与 main push 由 CI 依次执行 lint → build → test。

## 安全模型

> [!WARNING]
> 密码与密钥口令以明文存在 `$DSH_HOME/dsh-ssh.json`（目录 0700、文件 0600、原子写）——与
> ssh-skill 同一信任模型。它们从不下发浏览器、不写日志、不回显。

- `/api/dsh-ssh/*`、`/api/dsh-kube/*` 与终端 WebSocket upgrade 先采用 DSH 宿主 `connection` 决策，
  缺失或拒绝时回退严格 loopback + 同源校验；转发头本身绝不放行。远程访问依赖 DSH 自身的
  `--trusted-host` 配置。
- `proxyCommand` 是由宿主进程以其权限执行的 shell 命令，信任模型与 `~/.ssh/config` 中的同一行相同；
  它只来自用户 0600 存储，Agent 看不到命令原文，也不能创建或修改主机。
- Agent 转发（`forwardAgent`）按主机显式启用、默认关闭：启用后远端可以本机身份和本机密钥完成
  认证。本地端点解析不出时直接报错，绝不静默地不转发。
- `ssh_upload` / `ssh_download` 以宿主进程权限直接读写本机任意路径（不经 bash 沙箱）；exec /
  cluster 输出原样返回，`env` 可能把远端环境密钥带回对话。
- kubeconfig 文件、token、证书与 exec 插件参数绝不进入存储、日志、服务面或工具输出；只存路径、
  激活记录与 profile 路径，备份按凭据对待（0700 / 0600）。
- 切换 `current-context` 会改变所有使用该 kubeconfig 的终端所连的集群，所以始终需要人工确认、
  备份、校验与撤销。
- Agent 只能操作 GUI 里已配置的主机与集群，不能创建或修改远端对象与凭据。

## 已知限制

- 重建插件只刷新浏览器半区；宿主半区改动需要重启 `dsh web` 才生效。
- `link:` 安装要求仓库已执行 `pnpm install && pnpm -r build`；聚合包从自身目录解析能力包。
- npm 分发需要工作区里所有包都已发布（插件依赖 core）；`workspace:^` 范围由 `pnpm publish` 改写。
- K8s 标签需要 `kubectl`，不自动发现 `~/.kube/config`，并且刻意不浏览或操作集群资源。
- K8s 终端钩子一次只作用于一个启动文件（zsh / bash / fish）；Windows / PowerShell 只有宿主环境
  投影。

## 文档

- 各包 README：[SSH](packages/dsh/dsh-ssh/README.zh.md)、[Kubernetes](packages/dsh/dsh-kube/README.zh.md)、
  [UI 壳](packages/dsh/dsh-remote-panel/README.zh.md)、[聚合包](packages/dsh/dsh-remote/README.zh.md)、
  [CLI](packages/cli/remote-host/README.zh.md)、[ssh-core](packages/core/ssh-core/README.zh.md)、
  [kube-core](packages/core/kube-core/README.zh.md)、[remote-core](packages/core/remote-core/README.zh.md)
- 仓库约定与架构不变量：[AGENTS.md](AGENTS.md)
- 需求与设计记录：[.agents/notes/](.agents/notes/)

## License

MIT