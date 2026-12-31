# dsh-kube · DeepSeek Harness (DSH) kubeconfig context 管理插件

[English](README.md) | 中文

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-kube?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

<p align="center">
  <strong>在 DSH Web GUI 里查看并切换当前 kubeconfig context</strong><br>
  <em>集群登记 · 终端激活 · KUBECONFIG 合并视图 · 当前 use-context · 带备份与撤销的保真切换</em>
</p>

面向 DSH Web GUI 的 Kubernetes **上下文开关**。它不浏览、也不操作你的集群：登记你本来就在用的
kubeconfig 文件，**先把一个集群激活到终端**，再一次确认切换它的 context——你自己的终端里
`kubectl` 已经指向新的 context。所有操作都在本地：读 context 与切 context 都不访问 API Server，
也不会触发 exec 认证插件。

## 能力

| 能力 | 说明 |
| --- | --- |
| 集群登记 | 名称 + 1–8 条 kubeconfig 路径（文件或目录），存 `$DSH_HOME/dsh-kube.json`（0600、原子写）。只存路径，绝不复制凭据或 kubeconfig 内容 |
| 文件状态 | 详情页列出解析后的 kubeconfig 文件，并用状态列显示正常/缺失/不可读/目录为空，同时标出生效文件；侧栏圆点表示激活状态，不再表示文件健康度 |
| 终端激活 | 同一时刻只有一个**激活集群**。激活把合并值写入 `$DSH_HOME/dsh-kube.active`（0600，一行纯文本）并设置 DSH 宿主进程的 `KUBECONFIG`（`exportToHost`，默认开），所以 DSH agent 的下一次 shell 调用、新开的 DSH 终端立即继承；**不写 shell 启动文件**。可选的一次性「终端钩子」把同一状态文件接到 zsh `.zshenv` / bash `.bashrc` / fish `config.fish`，让 DSH 之外的新 shell（含非交互 `zsh -c`）也生效 |
| 合并视图 | 路径展开、目录扫描 `*.yaml/*.yml/*.conf/*.kubeconfig`、按真实路径去重；合并结果投影到 DSH 宿主 `KUBECONFIG`、状态文件与终端钩子，kubectl 子进程也用它 |
| 当前 context | 读**激活集群**的 `kubectl config view -o json`，显示合并后的 `current-context`，以及切换会写入哪个文件（合并列表的第一个文件）；未激活集群只读浏览 |
| context 列表 | 每条 context 的名称、cluster、user、默认 namespace，当前项有标记 |
| 应用切换 | 一次确认后写**激活集群**的 `current-context`。写入前做快照校验（外部改过就拒绝覆盖）、备份，再用**保真**方式只替换 `current-context` 一行，注释与未知字段不丢 |
| 校验 | 先写临时文件并用 `kubectl config current-context` 与 `kubectl config view` 双校验，通过后原子替换；随后回读合并视图，失败自动恢复备份 |
| 撤销 | 用同样的快照校验与回读，恢复被写入文件的最新备份 |
| Agent 工具 | `kube_list_contexts`（只读）：已登记集群、context 列表、`active` 标记与激活集群的当前 context。**不提供**写/激活工具——两者都必须由人在 GUI 操作 |
| 跨插件服务 | `dshKube`（`DSH_KUBE_API_VERSION = 2`）提供 `clusters.list/find`（含 `active`）、`contexts(id)`、`useContext(id, name)`；路径、profile 信息、文件内容与凭据一律不外露 |

插件是共享「远程」面板里的一个标签（见 `@zlink-cloudtech/dsh-remote-panel`）；单独安装时会回退到
自己的侧边栏入口。

## 为什么要自己写文件

`kubectl config use-context` 会把整份文件解析成结构体、改一个字段、再整体序列化写回，因此会丢注释，
并静默丢弃 schema 不认识的顶层字段（已用 kubectl 1.33.9 实测）。本插件改为文本级替换，再用 kubectl
校验结果、原子替换文件——文件其余部分逐字节不变。

## 激活如何生效

DSH agent 的 bash 工具执行的是 `bash -c`：既不是交互 shell 也不是 login shell，不读任何 rc 文件；
它继承的是 DSH 宿主进程的 `process.env`。所以激活把合并后的 `KUBECONFIG` 投影到三处：

1. **DSH 宿主环境**：插件设置宿主进程的 `KUBECONFIG`（`exportToHost`，默认开）。下一次 bash
   工具调用、新开的 DSH 终端、新启动的 MCP 进程都会继承；停用或关闭开关时还原原值（若期间被
   别人改过，只告警不覆盖）。
2. **状态文件** `$DSH_HOME/dsh-kube.active`：一行纯文本合并值，0600 原子写。钩子只读它，
   从不 `source`。
3. **一次性终端钩子**（可选，单独安装）：在 zsh 的 `~/.zshenv`（或 `$ZDOTDIR/.zshenv`）、bash 的
   `~/.bashrc` 或 fish 的 `config.fish` 写入一个受管理块，读取状态文件并在值变化时导出
   `KUBECONFIG`。zsh 非交互 shell 读 `.zshenv`，所以 `zsh -c` 也生效；bash 非交互 shell 只读
   `$BASH_ENV`，需要自己把它指向 `.bashrc`。已打开的交互终端在下一个提示符更新。

激活/停用只改状态文件与宿主环境，不再写 shell profile；只有安装、更新、卸载钩子或迁移旧版
`export KUBECONFIG` 块时才写启动文件。旧版的 `shell-profile` 激活记录仍然可读，面板会提示迁移。

## 安全模型

- 只存 kubeconfig **路径**、profile 路径与激活记录；token、证书、exec 插件参数与文件内容不会进入
  存储、日志、Agent 输出或 `dshKube` 服务面。
- 不联网：`config view` 与 `config use-context` 都是本地操作，不会执行 exec 认证插件。
- 激活会设置 DSH 宿主的 `KUBECONFIG` 并写状态文件；agent 的 shell 因此能看到 kubeconfig 路径并能
  直接运行 kubectl。插件仍不新增写工具，工具输出与服务面不含路径。终端钩子只在你显式点击安装时
  写入一次启动文件（目标 `shellProfilePath` 或自动识别；写前 0600 备份、校验外部修改）；插件
  加载/停用/卸载时绝不自动改启动文件。
- 写 `current-context` 会改变使用该 kubeconfig 的终端指向的集群，所以每次切换都要显式确认、
  备份、回读校验与撤销。
- `/api/dsh-kube/*` 先采用宿主 `connection` 决策，缺失或拒绝时回退严格 loopback；转发头本身不放行。
- 备份本身就是凭据副本：目录 0700、文件 0600、每集群保留 10 份，绝不写进日志、错误信息或对话。
  profile 备份在 `$DSH_HOME/kube-profile-backups/`（保留 3 份），按同样纪律处理。

## 已知限制

- 需要 `kubectl`（可通过插件设置 `kubectlPath` 指定路径）。
- 只写激活 kubeconfig 的 `current-context` 与 dsh-kube 自己的投影（状态文件、受管理钩子块）；
  context / cluster / user 一律只读。
- 集群必须先激活才能切换 context；换集群直接替换状态文件与宿主环境，不需要先停用。
- 宿主环境只影响之后启动的子进程：已经启动的持久 bash 工具会话、已打开的 DSH 终端、已启动的
  MCP 进程不会刷新。
- 终端钩子一次只支持一个目标文件，自动识别 zsh（`.zshenv`）/bash（`.bashrc`）/fish（`config.fish`）；
  可用 `shellProfilePath` 覆盖。Windows/PowerShell 只支持宿主环境投影，钩子显示不支持。
- bash 的非交互 shell 不读 `.bashrc`，只读 `$BASH_ENV`；需要自己设置 `BASH_ENV=~/.bashrc`。
- 钩子块里的状态文件路径在安装时写死；`DSH_HOME` 变了或钩子版本升级后状态显示「需要更新」，
  重新安装即可替换。
- 钩子文件里如果有更靠后的 `KUBECONFIG` 赋值，交互 shell 会以它为准；安装确认框会提示已有的
  `KUBECONFIG` 行。
- 多个 DSH home 共用同一个钩子文件时会互相覆盖钩子块；状态文件按 DSH_HOME 分开。
- 卸载前建议先停用并卸载终端钩子：插件不在卸载时改启动文件。
- 快照校验比较修改时间、大小与 SHA-256；读取与写入之间文件被改动会返回 `E_STALE_FILE`，不覆盖。
- kubeconfig 必须能被 kubectl 解析；解析失败原样报错，该集群的切换按钮禁用。
- 重新构建只更新浏览器半区；宿主半区要重启 `dsh web` 才加载。重启前，面板会把缺失的宿主接口
  报成「宿主未重启（请重启 DSH）」，而不是「插件未启用」。
- 不做 `~/.kube/config` 自动发现，需要显式登记路径。

## 安装

属于远程能力家族。推荐安装聚合包，一次装上本壳与两个能力；也可以单独安装本包：

```sh
### 聚合包（推荐）：壳 + SSH + K8s 一次装齐
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote

### 只装本包
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-kube
```

重启 `dsh web`，远程面板里出现 `K8s` 标签。同时安装
`@zlink-cloudtech/dsh-remote-panel` 可与 SSH 共用同一个侧边栏入口。聚合包与单装可以共存：
row id 不同，每个包只挂一份实例。

## 开发

```sh
pnpm --filter @zlink-cloudtech/dsh-kube test
pnpm --filter @zlink-cloudtech/dsh-kube typecheck
pnpm --filter @zlink-cloudtech/dsh-kube build
```
