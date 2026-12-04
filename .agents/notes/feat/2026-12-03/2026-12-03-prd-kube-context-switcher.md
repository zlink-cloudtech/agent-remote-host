# dsh-kube 需求规格（MVP v0.2：context 级管理）

| 项 | 内容 |
| --- | --- |
| 版本 | v0.2（修订：收敛到 context 级管理） |
| 日期 | 2026-12-03 |
| 主题 | 登记 kubeconfig → 看当前 `use-context` → 一键 apply 到目标 context；之后由用户自己开终端操作 |
| 关联 | 仓库 `AGENTS.md`（能力包纪律）、`packages/dsh-ssh`（参考实现） |
| 状态 | 已实现（PR #1，分支 `feat/kube-context-switcher`）；设计与实施说明见 [2026-12-03-plan-kube-context-switcher.md](./2026-12-03-plan-kube-context-switcher.md) |

> 变更说明：v0.1 包含资源浏览 / 监控 / describe / 日志 / 写操作。按 2026-12-03 的指示，
> 这些全部移出 MVP（见 §2.2 与 §13 的未排期清单）。本版只做**集群 context 级别的管理**：
> 读出「当前 context 是谁」，以及「把当前 context 切到另一个」。集群内部的管理动作交给用户在
> 自己的终端里完成。

## 0. 摘要

用户登记「集群 = 名称 + kubeconfig 路径集合」；插件用 `KUBECONFIG` 合成出合并视图，读出该
集群的 context 列表与当前生效的 `current-context`，并显示它写在哪个文件里。用户在面板里选中
另一个 context 点「应用」，插件备份原文件后执行 `kubectl config use-context`，回读校验，
界面立即标记新当前 context —— 用户关掉面板、打开自己的终端，`kubectl` 就已经指向新 context。

关键性质：**MVP 全程不连集群**。读 context 与切换 context 都是本地 kubeconfig 操作，
不发网络请求、不触发 exec 认证插件，因此没有「连不上 / 权限不足 / 证书过期」这类噪声，
失败面只剩「文件与 kubectl」。

用户需求到本文的落点：

| 需求 | 落点 |
| --- | --- |
| 添加 K8s 集群 | §4.4、§4.5、§6.1、§11 AE-1 |
| 集群名称 + kubeconfig 路径 | §3、§4.5、§5.2 |
| 远程类型维度 + 一级标签 SSH / K8s | §3、§4.1–4.3 |
| SSH 页与现有一致 | §4.3、§11 AE-9 |
| 当前 use-context 是谁 | §4.4、§5.3、§6.2 |
| apply 到新 context | §4.6、§5.4–5.6、§6.2 |
| 不做监控 / 集群信息 | §2.2 非目标、§13 未排期 |

## 1. 背景

- 现状：`dsh-ssh` 面板已占一个侧边栏入口，6 个页签，与远端运维强相关。
- kubeconfig 的现实：用户按 `KUBECONFIG="$HOME/.kube/config:$(find ~/.kube/configs ...)"`
  把多个文件拼成一个视图；context 多、名字相近，`kubectl config current-context` 要单独敲命令查，
  切错 context 的代价很高（对着 prod 执行 staging 的命令）。
- 用户要的不是「在面板里操作 k8s」，而是「在面板里把上下文切对，然后回自己终端干活」。
  这决定了本 MVP 的产品形态：一个**上下文开关**，不是集群控制台。

## 2. 目标与非目标

### 2.1 目标

- G1 集群登记：名称 + 1–8 条 kubeconfig 路径（文件或目录），落盘 `$DSH_HOME/dsh-kube.json`。
- G2 一级标签：面板顶部 `SSH | K8s`，切换不丢状态；SSH 页零回归。
- G3 当前 context：合并视图里的 `current-context`，并显示它实际写在哪个文件（生效文件）。
- G4 context 列表：名称、cluster、user、默认 namespace，当前项有标记。
- G5 apply：把目标 context 写成 `current-context`，带二次确认、写入前备份、写入后回读校验。
- G6 撤销：一键把 `current-context` 恢复成上一次 apply 之前的值。
- G7 防丢失更新：读取与写入之间文件被外部改动 → 拒绝写入并要求刷新，绝不覆盖用户刚做的修改。
- G8 失败可见：kubectl 的 stderr 原样返回，路径/解析/权限问题各有明确错误码。
- G9 Agent 只读感知：`kube_list_contexts` 让模型知道有哪些集群、当前在哪个 context；**不提供**切换工具。

### 2.2 非目标（明确移出 MVP）

- N1 不浏览集群资源：Pods / Deployments / Services / Nodes / Events 一律不做。
- N2 不做健康检查、监控、服务端版本、延迟、连接测试（这些都要连集群，违反「MVP 不连集群」）。
- N3 不做 describe / 日志 / exec / apply manifest / delete / scale / cordon / drain / port-forward。
- N4 不新增、不删除、不改写 context / cluster / user 条目；只允许改 `current-context` 这一个字段。
- N5 不自动发现或导入 `~/.kube/config`（Phase 2 再评估）。
- N6 不支持远端 SSH 主机上的 kubeconfig。
- N7 不引入 Kubernetes 客户端库；执行器只有 `kubectl`。
- N8 不做多集群批量操作。
- N9 Agent 不提供写工具（切换 context 会改变用户全局环境，必须由人在 GUI 里确认）。

## 3. 术语与领域模型

| 概念 | 定义 | 与 SSH 侧的对照 |
| --- | --- | --- |
| `RemoteKind` | `ssh` / `kube`；UI 一级标签、工具前缀、提示词按它分流 | 新增维度 |
| `Cluster`（登记项） | `id` + 名称 + kubeconfig 路径集合；只是「一组文件的命名」 | host 条目 |
| `KubeconfigSource` | 一个文件，或一个目录（按规则展开为多个文件） | 无 |
| `合并视图` | `KUBECONFIG=a:b:c` 下 kubectl 看到的整体（context 并集 + 首个非空的 current-context） | 无 |
| `CurrentContext` | 合并视图的 `current-context`，即用户终端里 `kubectl` 当前会用的那个 | 无 |
| `生效文件`（writeTarget） | 合并列表中**第一个存在的文件**；kubectl 读 `current-context` 与写 `use-context` 都以它为准 | 无 |
| `Apply` | 把目标 context 写成 `current-context`（等价 `kubectl config use-context <name>`） | 无 |
| `Backup` | apply 前对生效文件的整文件快照，用于撤销 | 无 |

模型：

```
Remote (kind)
 ├─ ssh   → Host(alias)                              [现有 dsh-ssh，不变]
 └─ kube  → Cluster(id, name, kubeconfigPaths[])
              └─ 合并视图 → { currentContext, contexts[], writeTarget, warnings[] }
```

约束：

- `id` 由 Host 生成（`k-` + 8 位十六进制）；名称可改，引用永远用 `id`。
- 名称库内唯一（去空白、忽略大小写），只用于人读与日志，从不作为命令参数。
- 不存储 `current-context`：它的事实来源永远是文件本身，插件只读、只写、不缓存为真相。

## 4. UI 规格

### 4.1 一级标签的归属（决策 D1，仍待确认）

仓库纪律是「一能力一包、能力包之间禁止互相 import」，而一级标签需要有人持有标签栏：

| 方案 | 做法 | 优点 | 代价 |
| --- | --- | --- | --- |
| A（推荐）新建组合包 `@zlink-cloudtech/dsh-remote-panel` | 壳包持有侧边栏入口 + 一级标签；SSH / K8s 各自把页面贡献给壳（slot 或客户端服务） | 零源码依赖；缺任一能力只显示一个标签；与仓库纪律一致 | dsh-ssh 的面板注册改为贡献式（一次性，约 100 行） |
| B 并入 dsh-ssh | 在 `SshPanel` 顶部直接加 `SSH \| K8s`，K8s 页也放 dsh-ssh | 最快 | dsh-ssh 被迫理解 K8s；K8s 无法独立安装；违反「一能力一包」 |
| C 两个独立入口 | K8s 单独一个侧边栏入口 | 最省事 | 不满足「一级标签」，仅作降级 |

本 MVP 页面很薄（一个列表 + 一个按钮），D1 的收益主要是架构正确性。
**已确认采用 A**（2026-12-03）：壳包由本仓库一并交付，dsh-ssh 的面板注册改为贡献式。

### 4.2 面板结构

```
┌──────────┬────────────────────────────────────────────────────┐
│ 集群     │ prod-shanghai        生效文件 ~/.kube/config       │
│          │ 当前 context  [ prod-sh ]              [刷新]      │
│          │                                                    │
│ ● prod   │ 名称        cluster    user     namespace          │
│ ○ staging│ ● prod-sh   sh-prod    admin    default            │
│          │ ○ staging   sh-stage   admin    default            │
│          │                                                    │
│ [+ 添加] │ [ 应用到选中 context ]   [ 撤销上次切换 ]          │
└──────────┴────────────────────────────────────────────────────┘
```

- 左栏集群列表：名称 + 一个状态点（文件正常 / 文件缺失 / 解析失败）；选中高亮。
- 右栏头部：`生效文件` 全路径（hover 展示），`当前 context` 徽标，`刷新`。
- context 表格：单选；当前项打点并置灰「应用」；列 = 名称 / cluster / user / namespace。
- 底部：`应用到选中 context`（选中项等于当前项时禁用）、`撤销上次切换`（无备份时禁用）。
- 一级标签与集群选中态存在 controller，切面板再回来不重置（与现有 `activeTab` 同法）。

### 4.3 SSH 页不变契约

- 6 个页签、顺序、交互、文案不变。
- DOM 锚点保持 `data-dsh-ssh-view` / `data-dsh-plugin="ssh"` / `data-dsh-part="tab-bar"`；
  壳只在外层加 `data-dsh-remote-view`。
- 现有 `tests/panel-*.test.tsx` 不改断言。

### 4.4 K8s 页状态机

| 状态 | 表现 |
| --- | --- |
| 无集群 | 左栏引导 + 「添加集群」；右栏空态说明 |
| 加载中 | 列表 skeleton；不阻塞左栏切换 |
| 文件缺失 | 状态点红；右栏顶部错误条，指明是哪条路径；`应用` 禁用 |
| 解析失败 | 状态点红；显示 kubectl 原始 stderr 摘要；`应用` 禁用 |
| 正常 | 展示表格；如 `current-context` 为空，顶部显示「未设置当前 context」 |
| 文件被外部修改 | 自动重新读取并提示「文件已在外部修改，已刷新」（保留当前选中项，若 context 消失则清空选中） |
| 写入失败 | 对话框内展示 kubectl stderr；提供「恢复备份」入口 |

### 4.5 添加 / 编辑集群弹窗

| 字段 | 必填 | 规则 | 说明 |
| --- | --- | --- | --- |
| 集群名称 | 是 | 1–64 字符；去空白后库内唯一（忽略大小写）；允许中文 | 仅用于展示 |
| kubeconfig 路径 | 是 | 1–8 条，每行一条；`~` 展开；展开后必须绝对；必须存在（文件或目录） | 目录按 §5.2 展开；保存原样保留 `~` |
| 备注 | 否 | ≤ 200 字符 | 列表与详情展示 |

弹窗行为：

- 路径失焦即校验（存在性与可读性）；不存在 → 阻止保存。
- 路径存在但读不出 context（空文件 / 非 kubeconfig）→ 允许保存，条目显示「解析失败」并在右栏给原因。
- 编辑保存后：清空该集群的读取缓存，重新读一次并刷新界面。

### 4.6 Apply 确认与反馈

确认对话框必须显示：

1. `当前 context` → `目标 context`（含 cluster / user，防止同名不同集群误切）；
2. 写入文件（生效文件全路径）；
3. 写入器的副作用：kubectl 会整文件重写，注释与未识别的自定义字段可能丢失（§5.6）；
   保真写入器没有这个副作用（Q4）；
4. 失败时自动恢复备份的说明。

按钮文案：`取消` / `应用`。应用成功后：表格当前项立即变更、顶部徽标更新、轻量提示
「已切换到 staging，可在终端执行 kubectl 验证」。

### 4.7 撤销

`撤销上次切换`：把 `current-context` 恢复成最近一次备份里的值，同样二次确认、同样回读校验。
撤销成功后备份链回退一格；没有备份时禁用。

## 5. kubeconfig 与 KUBECONFIG 策略（核心）

### 5.1 原则

1. 只登记路径：存储里不出现证书、token、client-key、exec 参数或 kubeconfig 原文。
2. 只写一个字段：`current-context`；其余内容语义不变（格式可能被 kubectl 重排，见 §5.6）。
3. 每次读取都用显式 `KUBECONFIG` 传给子进程，不依赖宿主环境，也不改宿主环境。
4. 命令一律 argv 数组 + `spawn`，绝不拼 shell。

### 5.2 合并视图构造

```
输入：cluster.kubeconfigPaths[]，home
1. expand：~ 展开、去空白、去空行
2. 不存在 → 记 warning 跳过；文件 → 收入；目录 → 列 *.yaml/*.yml/*.conf/*.kubeconfig，
   按文件名字典序收入
3. 按 realpath 去重，保留首次出现顺序
4. KUBECONFIG = files.join(path.delimiter)   // POSIX ':'，Windows ';'
5. 为空 → 失败 E_NO_KUBECONFIG（不执行 kubectl）
```

与你 shell 片段的差异（README 说明）：只收 kubeconfig 扩展名（避免目录里的 README 让 kubectl
整体报错）、目录排序固定、realpath 去重、只传子进程。

### 5.3 读取（当前 context 与列表）

- 一次 `kubectl config view -o json`（**不带 `--raw`**）拿合并视图：`current-context`、contexts。
- `config view` 不联网、不执行 exec 插件，纯本地解析。
- `生效文件` = 合并顺序中第一个存在的文件（已实测：kubectl 的读与写都以它为准，见 §5.6）；界面展示这个路径。
- 读取时同时记录每个文件的 `mtimeMs + size + sha256` 作为「读取快照」，apply 时用于比对。
- 缓存：以「路径集合 + 每个文件 mtime/size」为键，命中即复用；任何文件变化自动失效。

### 5.4 写入（apply）

```
precondition  context != current                → 否则直接返回成功（幂等，不写文件）
precondition  读取快照与文件当前状态一致          → 否则 E_STALE_FILE（409），要求刷新
1. 备份生效文件到 $DSH_HOME/kube-backups/<clusterId>/<ts>-<sha8>.yaml（0600）
2. 写入器（writer，默认 preserve，见 §5.6 / §6.5）：
   a) preserve：只替换生效文件顶层 current-context 行（缺失则追加），其余字节不动
   b) kubectl：env = { ...process.env, KUBECONFIG: merged }；kubectl config use-context <name>
      仅在显式配置 writer=kubectl 时使用，不自动降级（避免静默丢内容）
3. 回读 kubectl config current-context（同一 env）
   回读值 === 目标 → 成功；否则视为失败并恢复备份
4. 失败：把备份写回生效文件，返回 E_APPLY_FAILED + kubectl stderr
```

要点：

- 写入落点=`KUBECONFIG` 列表中的第一个文件，与 current-context 原本在哪个文件无关
  （kubectl 1.33.9 实测）；两种写入器都遵守同一条落点。
- 同一集群的 apply 串行（进程内互斥）；跨集群可并行。
- context 不存在于合并视图 → `E_CONTEXT_NOT_FOUND`，不备份、不写。
- 只把 `name` 作为参数；不拼接任何用户输入到命令串。

### 5.5 丢失更新防护

- 读取快照（mtime + size + sha256）与写入前状态不一致 → 409 `E_STALE_FILE`，附带当前快照，
  前端提示「文件已被外部修改，已刷新，请重试」。
- 防止覆盖用户在终端里刚做的修改；不允许「先备份再盲写」。

### 5.6 写入的副作用：kubectl 会「整文件重写」

`kubectl config use-context` 不是行内替换：它把文件解析成结构体、改 `current-context`、
再把整个结构序列化回磁盘。用 kubectl 1.33.9（macOS）对临时双文件实测，一次切换后：

| 观察项 | 结果 |
| --- | --- |
| 注释行 | 丢失 |
| 未识别的顶层字段（如 `custom-top-level: keep-me`） | **被丢弃**（不在 kubeconfig schema 内） |
| 顶层键顺序 | 重排（apiVersion、clusters、contexts、current-context、kind、preferences、users） |
| 嵌套键顺序（server 与 certificate-authority-data、namespace 与 user） | 重排 |
| token / 证书数据 | 保留 |
| 文件权限 0600 | 保留 |
| 写入落点 | `KUBECONFIG` 中的**第一个文件**；即使 current-context 原本来自第二个文件、或第一个文件没有该字段，也写第一个 |

结论：对「只有标准字段」的 kubeconfig，重写是安全的；对「带注释 / 自定义字段 / 手工排版」的
文件，会**静默丢内容**。两种写入器：

- **preserve 保真写入（默认，已确认 2026-12-03）**：只在生效文件里替换顶层 `current-context`
  行（缺失则追加），其余字节原样保留；写完照样用 kubectl 回读校验，失败立即恢复备份。
  需要处理 CRLF、行尾注释、重复键等边界；**无法安全定位时拒绝写入**（`E_WRITE_UNSAFE`），
  不猜、不自动降级。
- **kubectl 写入（可配置，显式开启）**：官方语义、实现最省事；确认框必须写明
  「注释与自定义字段可能丢失」，写入前备份、失败回滚。

其他：

- 备份文件 0600，保留最近 10 份/集群，超出按时间淘汰。
- 不允许留下半写文件：写入失败立即用备份覆盖回去。
- 复现方式：临时目录放两个 kubeconfig（a 无 current-context、b 有），`KUBECONFIG=a:b
  kubectl config use-context <b 中的 context>`，diff 前后即可看到「写第一个文件 + 整文件重排」。

### 5.7 撤销

- `restore(clusterId, backupId?)`：默认最新备份；同样做丢失更新检查、回读校验。
- 撤销只恢复文件，不改 store；撤销后再撤销会沿备份链回退。

## 6. Host 半区设计

### 6.1 存储 `$DSH_HOME/dsh-kube.json`

```json
{
  "version": 1,
  "clusters": [
    {
      "id": "k-8f3a1c2b",
      "name": "prod-shanghai",
      "kubeconfigPaths": ["~/.kube/config", "~/.kube/configs"],
      "description": "生产集群（切 context 用）",
      "createdAt": 1764800000000,
      "updatedAt": 1764800000000
    }
  ]
}
```

- 目录 0700、文件 0600、tmp + rename 原子写（与 `dsh-ssh` store 同法）。
- 损坏 / JSON 解析失败 → 原样报错，不静默重建。
- 未知字段保留；`version` 高于当前 → 拒绝写入并提示升级。

### 6.2 引擎操作

| 方法 | 实现 | 网络 | 超时 |
| --- | --- | --- | --- |
| `listClusters()` | 只读 store | 否 | — |
| `read(clusterId)` | `config view -o json` + 文件快照 | 否 | 10s |
| `apply(clusterId, context, expected)` | 备份 → 写入器（kubectl / 保真，Q4）→ 回读 | 否 | 10s |
| `restore(clusterId, backupId?)` | 覆盖备份 → 回读 | 否 | 10s |
| `backups(clusterId)` | 列备份（id / 时间 / 原 current-context） | 否 | — |

错误码：`E_NO_KUBECONFIG`、`E_KUBECONFIG_UNREADABLE`、`E_KUBECTL_NOT_FOUND`、
`E_CONTEXT_NOT_FOUND`、`E_STALE_FILE`、`E_APPLY_FAILED`、`E_RESTORE_FAILED`、`E_LOCKED`。

### 6.3 路由 `/api/dsh-kube/*`

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/clusters` | 集群列表 + 每项的读取摘要（当前 context / 状态） |
| POST | `/clusters` | 新建 |
| PATCH | `/clusters/:id` | 编辑 |
| DELETE | `/clusters/:id` | 删除登记项（不动文件） |
| GET | `/clusters/:id/contexts` | `{ current, contexts[], writeTarget, snapshot, warnings[] }` |
| POST | `/clusters/:id/use-context` | `{ name, snapshot }` → 写入并回读 |
| GET | `/clusters/:id/backups` | 备份列表 |
| POST | `/clusters/:id/restore` | `{ backupId?, snapshot }` → 恢复 |

准入：先采用宿主 `connection` 决策，缺失或拒绝回退**严格 loopback**（复用 `shared/host/connection-trust`
与 `loopback`）；handler 全部经 `runGuarded`。**不存在**任何资源/日志路由（范围守卫，AE-10 断言路由表）。

### 6.4 跨插件服务面 `dshKube`

```ts
export const DSH_KUBE_SERVICE = 'dshKube'
export const DSH_KUBE_API_VERSION = 1

interface DshKubeCluster {
  id: string
  name: string
  currentContext?: string
  contexts: string[]
}

interface DshKubeService {
  apiVersion: 1
  clusters: { list(): DshKubeCluster[]; find(id: string): DshKubeCluster | undefined }
  useContext(id: string, name: string): Promise<{ previous?: string; current: string }>
}
```

- 薄转发、无状态，随总开关 `provide` / 撤走；
- 不含 `kubeconfigPaths`、生效文件路径、kubeconfig 原文、token / cert / exec 命令；
- `useContext` 是**写操作**（改用户 kubeconfig），服务面文档与测试都要标明；
- `tests/service.test.ts` 逐字段断言「不含路径与凭据」。

### 6.5 插件配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关（路由 / 工具 / 服务面同批挂载与撤走） |
| `announceToAgent` | `false` | 系统提示词段是否启用 |
| `kubectlPath` | `kubectl` | 可执行文件名或绝对路径 |
| `writer` | `preserve` | `preserve`（保真）/ `kubectl`（整文件重写） |
| `commandTimeoutMs` | `10000` | 单次 kubectl 操作上限 |
| `backupKeep` | `10` | 每集群保留的备份份数 |

全部字段用 schemastery 的 `.volatile()`，经 `loader/volatile-update` 热更新（与 `dsh-ssh` 一致）；
`writer` 改动不需要重挂载，下一次 apply 即生效。

## 7. Agent 工具面

| 工具 | 参数 | 说明 |
| --- | --- | --- |
| `kube_list_contexts` | `cluster?` | 列出已登记集群、context 列表、当前 context；不带 `cluster` 列全部 |

规则：

- 只有这一个工具，**只读**；不提供 `kube_use_context`（改用户全局环境必须由人点确认）。
- `cluster` 只接受已登记的 `id` 或名称；未登记 → 报错并引导去 GUI，不得臆造。
- 输出不含 kubeconfig 路径、文件内容、token；名称与 context 可以给。
- 系统提示词段与 `announceToAgent` 联动（默认关闭，与 SSH 一致）；文案说明「切换 context 请在
  GUI 中操作，切换后用户终端即刻生效」。

## 8. 安全与信任模型

- **不落凭据**：插件只存 kubeconfig 路径；context 名、cluster 名、user 名可展示。
- **写入是全局副作用**：`current-context` 影响用户所有终端；因此必须人工确认、必须备份、
  必须回读校验、必须有撤销。
- **不联网**：MVP 的读与写都只走 `kubectl config`，不触发 exec 插件、不访问 API Server。
- **最小暴露**：Agent 与服务面拿不到路径与文件内容；路径只出现在面板 API（本机用户自己的数据）。
- **不注入 shell**：argv 数组；context 名做格式校验（RFC 1123 子集）后再进参数。
- **备份即凭据副本**：备份文件同样 0600，目录 0700；日志、错误信息、对话里绝不出现文件内容。
- **准入**：connection 决策 / 严格 loopback 回退，不靠转发头。

## 9. 边界与错误处理

| 场景 | 期望 |
| --- | --- |
| kubectl 不存在 | `E_KUBECTL_NOT_FOUND`；面板顶部 banner + 安装提示 + `kubectlPath` 配置入口 |
| 路径不存在 | 保存时阻止；已登记条目变「文件缺失」，`应用` 禁用 |
| 目录里没有 kubeconfig | 明确区分于「不存在」：目录已找到但无可读文件 |
| YAML 解析失败 | 原样显示 kubectl stderr（含文件名）；`应用` 禁用 |
| `current-context` 为空 | 顶部提示「未设置当前 context」；仍可 apply（写入即设定） |
| 目标 context 不存在（外部删了） | `E_CONTEXT_NOT_FOUND`；刷新后从列表消失 |
| 读取后被外部修改 | `E_STALE_FILE`（409），前端刷新后要求重试 |
| 生效文件只读 | `E_APPLY_FAILED` + stderr；提示检查文件权限 |
| 文件含注释 / 自定义字段 | kubectl 写入会丢失（§5.6）：确认框提示、写入前备份、可撤销 |
| 写入后回读不一致 | 自动恢复备份 + `E_APPLY_FAILED`；绝不报成功 |
| 恢复失败 | 保留备份，明确报错（不删备份、不静默） |
| 同集群并发 apply | 串行；第二个请求等待或 `E_LOCKED` |
| 删除集群时在途 apply | 先完成或 abort；返回 `CLUSTER_REMOVED` |

## 10. 非功能需求

- 性能：读 context ≤ 500ms（本地 config view）；apply ≤ 1s；不轮询、不后台扫描。
- 文件监听：按需读取 + 每次读取比对 mtime/size；不做 fs.watch（跨平台噪声大）。
- 并发：同集群写串行；全局读并发上限 4。
- i18n：`zh` / `en` 成对，命名空间 `dsh-kube`；壳包用 `dsh-remote-panel`。
- a11y：集群列表与 context 表可用键盘操作；应用对话框焦点管理；错误 `role="alert"`。
- 主题：只用 shell CSS 变量，复用 `panel.module.css` 风格。
- 兼容：Node `^24.22.3 || >=26.13.1`；macOS / Linux / Windows（路径分隔符见 §5.2）。
- 可测试性：**假 kubectl**（临时目录脚本，按 argv 改写 yaml）+ temp HOME，覆盖多文件、
  丢失更新、失败恢复；不依赖真实集群。

## 11. 验收标准

| # | 场景 | 期望 |
| --- | --- | --- |
| AE-1 | 添加集群（名称 + 现存文件） | 列表出现；`dsh-kube.json` 0600；重启后仍在 |
| AE-2 | 当前 context | 面板显示值与 `kubectl config current-context`（同一 KUBECONFIG）一致 |
| AE-3 | context 列表 | 名称 / cluster / user / namespace 与 `kubectl config view` 一致 |
| AE-4 | apply | 确认后 `kubectl config current-context` 立即变为目标；面板回读一致；保真模式下文件其余字节不变 |
| AE-5 | 多文件 | context 定义在第二个文件、写入落在第一个文件；用户 shell 的合并视图生效 |
| AE-6 | 备份与撤销 | apply 生成 0600 备份；撤销后 current-context 恢复且回读一致 |
| AE-7 | 丢失更新 | 应用前外部改文件 → 409，界面提示刷新，文件未被覆盖 |
| AE-8 | 失败恢复 | 模拟写入失败 → 自动恢复备份，界面报错不含文件内容 |
| AE-9 | 一级标签与 SSH 回归 | `SSH \| K8s` 可切换且状态保留；SSH 6 页签与既有测试全绿 |
| AE-10 | 范围守卫 | 路由表快照不含资源 / 日志 / describe 接口；Agent 只注册 `kube_list_contexts` |
| AE-11 | 服务面 | `dshKube` 无路径、无文件内容、无凭据 |
| AE-12 | 准入 | 非 loopback 且 connection 拒绝 → 403；loopback 正常 |
| AE-13 | 回归 | `pnpm -r test` / `typecheck` / `build` / `sync-shared:check` 全绿 |
| AE-14 | 保真写入 | 切换后只有 `current-context` 行变化：注释、自定义字段、键顺序、CRLF 全部保持 |
| AE-15 | 写入安全 | 重复 `current-context` / 结构异常 → `E_WRITE_UNSAFE`，文件未被修改，提示改用 writer=kubectl |

## 取代（2026-12-04）

[终端激活 PRD](../2026-12-04/2026-12-04-prd-kube-terminal-activation.md) 取代本文 §4.2 的“状态点 =
文件正常/缺失/解析失败”：状态点改为激活状态，文件健康度移到详情页文件列表的状态列（详见新 PRD）。

## 12. 里程碑

| 阶段 | 内容 | 完成定义 |
| --- | --- | --- |
| M0（1–2 天） | 壳包 + `SSH \| K8s` 一级标签；SSH 页贡献化；K8s 空页 | 标签可切换且状态保留；SSH 测试全绿 |
| M1（2 天） | store、合并视图、context 读取、集群增删改查、`kube_list_contexts` | AE-1/2/3/9/10 通过 |
| M2（2–3 天） | apply + 备份/撤销 + 丢失更新 + 回读校验 + 失败恢复 | AE-4/5/6/7/8 通过 |
| M3（1–2 天） | 服务面、i18n、README/AGENTS、错误矩阵收尾 | AE-11/12/13 通过 |

## 13. 决策与待确认

| # | 问题 | 建议 |
| --- | --- | --- |
| D1 | `apply` 语义 | **已确认**：写 `current-context`（`kubectl config use-context` 语义），让用户终端立即生效 |
| D2 | 一级标签归属 | **已确认**：方案 A，新建 `dsh-remote-panel` 壳包 |
| D3 | 写入落点 | **已实测**：`KUBECONFIG` 首个文件（kubectl 1.33.9）；两种写入器一致 |
| D4 | 写入实现 | **已确认**：默认 `preserve` 保真写入；kubectl 写入作为显式配置项，不自动降级 |
| Q5 | 备份保留策略 | 10 份/集群，超期淘汰；撤销只回退一格 |
| Q6 | Agent 是否需要写工具 | 不建议（改变用户全局环境必须人工确认） |

### 未排期（v0.1 移出的能力，记录备查）

资源浏览（Pods / Deployments / Services / Nodes / Events）、describe、日志、健康检查与服务端版本、
写操作（apply manifest / delete / scale / cordon / drain / exec）、port-forward、自动发现与导入、
远端主机上的 kubeconfig、多集群批量操作。
