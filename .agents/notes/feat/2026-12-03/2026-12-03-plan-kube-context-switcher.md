# dsh-kube 设计与实施计划（context 级管理 + 远程面板壳）· 2026-12-03

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现并通过验收（PR #1，分支 `feat/kube-context-switcher`） |
| 需求 | [2026-12-03-prd-kube-context-switcher.md](./2026-12-03-prd-kube-context-switcher.md) |
| 范围 | 登记 kubeconfig、显示当前 `use-context`、保真切换并支持撤销；一级标签 `SSH \| K8s` |
| 不做 | 资源浏览 / 监控 / describe / 日志 / exec / apply manifest / port-forward；MVP 全程不连集群 |

## 0. 决策记录

| 编号 | 决策 | 依据 |
| --- | --- | --- |
| D1 | `apply` = 写 kubeconfig 的 `current-context`（等价 `kubectl config use-context`），让用户终端立即生效 | 用户确认；否则用户无法在自己终端里看到切换结果 |
| D2 | 一级标签由新包 `@zlink-cloudtech/dsh-remote-panel` 持有（不从属于 SSH 或 K8s） | 用户确认；维持「一能力一包、能力之间零源码依赖」 |
| D3 | 写入落点 = `KUBECONFIG` 合并列表中的**第一个存在的文件** | kubectl 1.33.9 双文件实测：读与写都以首个文件为准，即使 current-context 原本来自第二个文件 |
| Q4 | 写入实现用**保真文本替换**，不用 `kubectl config use-context` 写文件 | 实测后者整文件重写：丢注释、静默丢弃 schema 外的顶层字段、键顺序重排 |
| Q5 | 备份保留 10 份/集群；撤销只回退一格（恢复最新备份） | MVP 简洁性 |

## 1. 目标与验收口径

1. 用户登记「集群 = 名称 + 1–8 条 kubeconfig 路径（文件或目录）」，重启后仍在；
2. 面板显示合并视图里的当前 context，以及切换会写入哪个文件；
3. 一次确认把另一个 context 写成 `current-context`：写前快照校验、备份、临时文件双校验、原子替换、回读校验，失败自动回滚；
4. 支持撤销上一次切换；
5. 外部改动与面板读取之间的竞争返回 409，绝不覆盖；
6. SSH 页功能与改动前一致；Agent 只有只读的 `kube_list_contexts`。

验收即 PRD 的 AE-1…AE-13 + 四条门禁（`pnpm -r typecheck` / `test` / `build` / `sync-shared:check`）。

## 2. 架构

### 2.1 包与依赖方向

```
dsh-remote-panel（新，client 为主）
   │  客户端 cordis 服务 remoteShell: { apiVersion: 1, register(tab) }
   ├── dsh-ssh  client ── 贡献 { id:'ssh',  order:10 }
   └── dsh-kube client ── 贡献 { id:'kube', order:20 }

dsh-kube host ── /api/dsh-kube/* · kube_list_contexts · dshKube
```

- 能力包之间零相互 import；壳与能力之间只有两份共享物：`shared/client/remote-panel-contract.ts` 的生成副本与运行期服务 `remoteShell`。
- `register(tab)`：按 `order` 升序插入；同 `id` 覆盖；disposer 只移除自己那一条；释放前台标签时回退到剩余第一个。

### 2.2 两种入口（回退协议）

能力包**先**注册自带侧边栏入口，**再** `ctx.inject(['remoteShell'])`：

- 服务出现 → 撤下自带入口，登记一级标签页；
- 服务消失（壳卸载）→ 移除标签页，恢复自带入口；
- 契约版本不符或 `register` 抛错 → 保留自带入口并 `console.warn`，绝不 throw。

因此单装 SSH 或 K8s 仍然可用，三包同装时只有一个「远程」入口。cordis 的 `ctx.inject` 回调返回值会被当作 disposer 收集（`fiber._execute` 的 `collect`），这条生命周期依赖该语义。

### 2.3 嵌入形态

壳拥有页头、返回按钮与一级标签；贡献页以 `embedded` 渲染：SSH 页不画自己的 `panelHeader`（含 `data-dsh-center-view-back`），只保留 6 个页签；`active` 恒为 true（壳只挂载当前标签页），TunnelsTab 的轮询判定仍回落到 `controller.panelOpen`。layout 的 `syncPanelSelection` 只在自带入口存在时绑定。

## 3. 数据模型与接口

### 3.1 存储 `$DSH_HOME/dsh-kube.json`

```json
{ "version": 1, "clusters": [{ "id": "k-8f3a1c2b", "name": "prod", "kubeconfigPaths": ["~/.kube/config", "~/.kube/configs"], "description": "", "createdAt": 0, "updatedAt": 0 }] }
```

目录 0700、文件 0600、tmp + rename 原子写；名称去空白后忽略大小写唯一（1–64）；路径 1–8 条；未知字段保留；损坏 JSON 原样报错不重建；`version` 高于当前拒绝写入。只存路径，不存 `current-context`（事实来源永远是文件）。

### 3.2 线上协议（`src/protocol.ts`）

| 方法 | 路径 | 响应 |
| --- | --- | --- |
| GET/POST | `/api/dsh-kube/clusters` | `{ clusters }` / `{ cluster }`（201） |
| GET/PATCH/DELETE | `/api/dsh-kube/cluster?id=` | `{ cluster }` / `{ removed: true }` |
| GET | `/api/dsh-kube/contexts?id=` | `KubeContextsResult` 平铺（current / contexts / writeTarget / snapshot / warnings） |
| POST | `/api/dsh-kube/use-context` | `{ previous?, current, backupId }` |
| GET | `/api/dsh-kube/backups?id=` | `{ backups }`（新→旧） |
| POST | `/api/dsh-kube/restore` | `{ current? }` |

错误统一 `{ error, code? }`：400（`E_INVALID_INPUT` / `E_INVALID_NAME` / `E_AMBIGUOUS`）、403（非准入）、404（未找到 / `E_CLUSTER_REMOVED`）、409（`E_STALE_FILE` / `E_LOCKED`）、500。

准入：宿主 `connection` 决策优先，缺失或拒绝回退严格 loopback。

### 3.3 服务面 `dshKube`（import-free）

```ts
interface DshKubeCluster { id: string; name: string; currentContext?: string; contexts: string[] }
interface DshKubeService {
  apiVersion: 1
  clusters: { list(): DshKubeCluster[]; find(id: string): DshKubeCluster | undefined }
  contexts(id: string): Promise<{ current?: string; names: string[] }>
  useContext(id: string, name: string): Promise<{ previous?: string; current: string }>
}
```

不含 `kubeconfigPaths`、写入文件路径、文件内容或凭据；`tests/service.test.ts` 逐字段断言。

### 3.4 Agent 工具

唯一工具 `kube_list_contexts({ cluster? })`：只读，输出 `{ clusters: [{ id, name, currentContext?, contexts }] }`，表格渲染；未登记集群报错并引导去 GUI。不提供任何写工具。

## 4. 关键算法

### 4.1 合并视图

1. 逐条展开路径（`~`、去空白）；不存在记 warning 跳过；
2. 目录只收 `*.yaml|*.yml|*.conf|*.kubeconfig`（字典序）；
3. 按 realpath 去重、保留首次出现顺序；
4. `KUBECONFIG = files.join(path.delimiter)`，只传给子进程；
5. `writeTarget = files[0]`；为空 → `E_NO_KUBECONFIG`，不执行 kubectl。

读：一次 `kubectl config view -o json`（禁 `--raw`，纯本地、不触发 exec 插件）。

### 4.2 快照与乐观锁

快照 = 每个文件 `{ path, mtimeMs, size, sha256 }`，随 `contexts` 返回；apply / restore 必须回传并在写入前重新计算比对，不一致 → 409 `E_STALE_FILE`。

### 4.3 保真写入器（`src/writer.ts`）

```
nl = 文本含 \r\n ? '\r\n' : '\n'
hits = /^(current-context[ \t]*:[ \t]*)([^\r\n]*)$/gm
>1 命中 → E_AMBIGUOUS
1 命中  → 保留行尾注释，只替换值
0 命中  → 确保末尾换行后追加 current-context: <值>
值：/^[A-Za-z0-9._\/@+-]+$/ 写裸标量，否则 JSON 双引号转义
```

落盘：同目录 0600 临时文件 → `kubectl config current-context --kubeconfig <tmp>` 必须等于目标 + `config view --kubeconfig <tmp> -o json` 必须成功 → `rename` 覆盖（保留原权限位）；任一步失败删除临时文件并报 `E_APPLY_FAILED`。

### 4.4 apply 流程

```
1. context === current → 幂等成功（不写、不备份）
2. 快照校验 → E_STALE_FILE
3. context 不在合并视图 → E_CONTEXT_NOT_FOUND
4. 备份 writeTarget
5. writer 替换 + 双校验 + 原子替换
6. 合并视图回读 ≠ 目标 → 用备份回写 + E_APPLY_FAILED
7. 成功 → 清缓存，返回 { previous, current, backupId }
```

同集群写串行（进程内 Map），读并发上限 4，默认超时 10s（`commandTimeoutMs`）。

### 4.5 备份与撤销

`$DSH_HOME/kube-backups/<clusterId>/`（0700），文件名 `<yyyyMMddTHHmmssSSS>-<sha8>.yaml`（0600）；同毫秒分配递增时间戳，保证倒序 = 创建序；保留 10 份；`readBackup` 做文件名白名单 + resolve 防穿越。撤销默认恢复最新备份，同样做快照校验与回读。

## 5. 前端结构

- 壳：`RemoteShell.tsx`（页头 + `role=tablist` 一级标签，`data-dsh-part="kind-tab-bar"`）、`controller.ts`（`activeKind`/`panelOpen`/tabs 快照）、`native-panel.tsx`（`sidebar.panellist` 行 + keyed `main`，id/key 均为 `remote`）。
- K8s 页：左列集群列表（状态点、当前 context、context 数、`+ 添加集群`）；右列页头（名称、生效文件、当前 context 徽标、刷新/编辑/删除）、单选 context 表、底部「应用到选中 context」「撤销上次切换」；对话框（新建/编辑、apply/restore）复用同一份确认文案；请求序号防串台；409 提示刷新且不自动重试。
- 状态：`panel/controller.ts` 持有 `clusterId / data / loading / error / backups / selectedContext / busy`；跨标签切换保留。
- DOM 钩子：`data-dsh-remote-view`、`data-dsh-kube-view`、`data-dsh-part="cluster-list"`、`data-context`、`data-current-context`。
- i18n：`dsh-remote-panel` / `dsh-kube` 命名空间，zh/en 键成对；a11y：tablist/表格/对话框焦点/错误 `role="alert"`。

## 6. 文件地图

新增：
- `shared/client/remote-panel-contract.ts`（+ 三个生成副本）
- `packages/dsh-remote-panel/`：`src/index.ts`、`src/client/{index,RemoteShell,controller,native-panel,locales,contract,telemetry,remote-panel.module.css}`、测试、包配置、README/AGENTS
- `packages/dsh-kube/`：host `{store,kubeconfig,kubectl,writer,backups,engine,routes,tools,service,index,protocol}`、client `{index,api,locales,panel/*}`、测试、包配置、README/AGENTS

修改：
- `packages/dsh-ssh/src/client/{index,native-panel,panel/SshPanel}`、`tests/{panel-shell,remote-shell-contribution}`、`package.json`（0.5.0）、README/AGENTS
- `scripts/sync-shared.mjs`（MANIFEST）、根 `README.md`/`AGENTS.md`、`pnpm-lock.yaml`、`.gitignore`

## 7. 测试策略

| 层 | 覆盖 |
| --- | --- |
| 单测（假 kubectl：临时目录里按 argv 输出 JSON / 改写 `--kubeconfig` 文件 / 注入 stderr 与退出码） | kubeconfig 合并、目录扫描、去重、快照；writer 字节级保真 / CRLF / 重复键 / 行尾注释 / 追加；store 唯一名与 0600；apply 幂等 / stale / 回读不一致回滚 / 写串行；备份 0600 / 裁剪 / 防穿越；restore；路由 403/405/400/404/409；工具只读；服务面无路径凭据 |
| jsdom | 壳的槽位注册（真实 `SlotCore`）、标签排序/覆盖/回退、状态保留、空态；kube 列表/表格/对话框/409 提示 |
| 真实实例 | 隔离 `DSH_HOME` + 临时 kubeconfig + CDP 驱动 GUI：标签切换、apply、撤销、无重复页头 |

## 8. 实施顺序与门禁

1. 共享契约 + sync + 壳包；
2. `dsh-ssh` 贡献化（含回退）与既有测试回归；
3. `dsh-kube` Host（store → kubeconfig → kubectl → writer → backups → engine → routes → tools/service）；
4. `dsh-kube` Client（api → controller → 页面/对话框 → 测试）；
5. 文档、i18n、门禁、隔离实例验收。

门禁：`pnpm -r typecheck`、`pnpm -r test`、`pnpm -r build`、`pnpm sync-shared:check` 全绿；真实 sshd 的 3 个 SFTP 用例在沙箱内失败属已知环境限制。

## 9. 实测结果与偏差

- kubectl 1.33.9：写入落点恒为 `KUBECONFIG` 首个文件；`use-context` 整文件重写会丢注释与未知顶层字段——两条都写进了 PRD 与包级 AGENTS。
- 单元测试：`dsh-kube` 130/130、`dsh-remote-panel` 26/26、`dsh-ssh` 354/357（3 个 real-sshd 环境失败）。
- 隔离实例验收：侧边栏仅一个「远程」入口；`SSH | K8s` 可切换且状态保留；SSH 页 6 标签、无双页头；当前 context = `prod-ctx`；GUI 内 apply 后外部 `kubectl config current-context` = `stage-ctx`，文件仅 `current-context` 行变化、注释与自定义字段保留；撤销对话框恢复 `prod-ctx`；外部改文件后 apply 返回 409 且未覆盖；备份/存储权限 0600/0700。
- 偏差：`GET /clusters` 不主动 spawn kubectl（列表不阻塞），只返回缓存过的读取摘要；K8s 页首次选中集群时才读取 context。

## 10. 风险与未排期

- 保真写入依赖 YAML 顶层行的正则假设，靠「临时文件 + kubectl 双校验」兜底；极端文件（块标量内出现同名列）会因校验失败而拒绝写入，不会写坏。
- 备份即凭据副本：0700/0600，绝不进入日志、错误或对话。
- 未排期：资源浏览、describe、日志、健康检查、写操作（apply/delete/scale/exec/cordon/drain）、port-forward、自动发现 `~/.kube/config`、远端主机上的 kubeconfig、多集群批量操作。
