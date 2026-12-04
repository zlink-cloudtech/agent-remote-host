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
  <em>集群登记 · KUBECONFIG 合并视图 · 当前 use-context · 带备份与撤销的保真切换</em>
</p>

面向 DSH Web GUI 的 Kubernetes **上下文开关**。它不浏览、也不操作你的集群：登记你本来就在用的
kubeconfig 文件，看清当前是哪个 context，一次确认完成切换——然后打开你自己的终端，`kubectl`
已经指向新的 context。所有操作都在本地：读 context 与切 context 都不访问 API Server，也不会触发
exec 认证插件。

## 能力

| 能力 | 说明 |
| --- | --- |
| 集群登记 | 名称 + 1–8 条 kubeconfig 路径（文件或目录），存 `$DSH_HOME/dsh-kube.json`（0600、原子写）。只存路径，绝不复制凭据或 kubeconfig 内容 |
| 合并视图 | 路径展开、目录扫描 `*.yaml/*.yml/*.conf/*.kubeconfig`、按真实路径去重，只把合并结果作为子进程的 `KUBECONFIG`，不修改你的 shell 环境 |
| 当前 context | 读 `kubectl config view -o json`，显示合并后的 `current-context`，以及切换会写入哪个文件（合并列表的第一个文件） |
| context 列表 | 每条 context 的名称、cluster、user、默认 namespace，当前项有标记 |
| 应用切换 | 一次确认后写 `current-context`。写入前做快照校验（外部改过就拒绝覆盖）、备份，再用**保真**方式只替换 `current-context` 一行，注释与未知字段不丢 |
| 校验 | 先写临时文件并用 `kubectl config current-context` 与 `kubectl config view` 双校验，通过后原子替换；随后回读合并视图，失败自动恢复备份 |
| 撤销 | 用同样的快照校验与回读，恢复被写入文件的最新备份 |
| Agent 工具 | `kube_list_contexts`（只读）：已登记集群、context 列表与当前项。**不提供**写工具——切换 context 会改变用户全局环境，必须由人操作 |
| 跨插件服务 | `dshKube`（`DSH_KUBE_API_VERSION = 1`）提供 `clusters.list/find`、`contexts(id)`、`useContext(id, name)`；路径、文件内容与凭据一律不外露 |

插件是共享「远程」面板里的一个标签（见 `@zlink-cloudtech/dsh-remote-panel`）；单独安装时会回退到
自己的侧边栏入口。

## 为什么要自己写文件

`kubectl config use-context` 会把整份文件解析成结构体、改一个字段、再整体序列化写回，因此会丢注释，
并静默丢弃 schema 不认识的顶层字段（已用 kubectl 1.33.9 实测）。本插件改为文本级替换，再用 kubectl
校验结果、原子替换文件——文件其余部分逐字节不变。

## 安全模型

- 只存 kubeconfig **路径**；token、证书、exec 插件参数与文件内容不会进入存储、日志、Agent 输出或
  `dshKube` 服务面。
- 不联网：`config view` 与 `config use-context` 都是本地操作，不会执行 exec 认证插件。
- 写 `current-context` 会改变本机所有终端指向的集群，所以每次都要显式确认、备份、回读校验与撤销。
- `/api/dsh-kube/*` 先采用宿主 `connection` 决策，缺失或拒绝时回退严格 loopback；转发头本身不放行。
- 备份本身就是凭据副本：目录 0700、文件 0600、每集群保留 10 份，绝不写进日志、错误信息或对话。

## 已知限制

- 需要 `kubectl`（可通过插件设置 `kubectlPath` 指定路径）。
- 只写 `current-context`；context / cluster / user 一律只读。
- 快照校验比较修改时间、大小与 SHA-256；读取与写入之间文件被改动会返回 `E_STALE_FILE`，不覆盖。
- kubeconfig 必须能被 kubectl 解析；解析失败原样报错，该集群的切换按钮禁用。
- 不做 `~/.kube/config` 自动发现，需要显式登记路径。

## 安装

属于远程能力家族。推荐安装聚合包，一次装上本壳与两个能力；也可以单独安装本包：

```sh
### 聚合包（推荐）：壳 + SSH + K8s 一次装齐
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh-remote

### 只装本包
dsh plugin --profile web add link:$(pwd)/packages/dsh-kube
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
