# AGENTS.md — dsh-remote

远端能力仓库：领域逻辑放在与宿主无关的 **core** 包，DSH 插件与命令行是建在 core 之上的
**应用**。当前覆盖 SSH 与 Kubernetes（kubeconfig），后续同类能力与新应用（如 MCP server）
按同一套模式扩展。

一句话原则：**一个远端能力 = 一个 core 包 + 每个应用里的一层薄适配；能力之间零源码依赖；
core 不认识任何应用。**

> 本文件只写仓库级知识。进入 `packages/<layer>/<pkg>/` 前先读该包 `AGENTS.md`；包内布局、
> 命令与约束不在此重复，冲突时以包内为准。

## 仓库结构

```
.agents/notes/        需求与设计记录：feat/<YYYY-MM-DD>/<YYYY-MM-DD>-{prd,plan}-<slug>.md
.github/workflows/    CI（lint → build → test）与 tag / 手动 Release（npm 发布）
packages/
  core/               领域核心层：不依赖 DSH、不认识任何应用，数据路径由应用传入
    remote-core/      领域无关设施：0700/0600 原子写、~ 展开
    ssh-core/         SSH 引擎：主机存储 / 连接池 / exec / PTY / SFTP / 隧道 / 集群
    kube-core/        kubeconfig context 管理：登记 / 合并读取 / 保真切换 / 激活
  dsh/                DSH 插件应用层：路由、工具、服务面、Web GUI 面板
    dsh-ssh/          SSH 插件（依赖 ssh-core）
    dsh-kube/         Kubernetes 插件（依赖 kube-core）
    dsh-remote-panel/ 远程 UI 壳：唯一边栏入口 + 一级标签
    dsh-remote/       分发聚合 bundle：一次安装挂载壳 + SSH + K8s（无运行时逻辑）
  cli/                独立应用层：不依赖 DSH
    remote-host/      命令行 `remote-host`（npm 包 @zlink-cloudtech/remote-host）
shared/               DSH 插件专用的 Host 共享源码 + client 构建预设（唯一事实源；core 与 cli 不用）
  host/               dsh-home / http / loopback / connection-trust / mount-once /
                      tool-surface / pair-access / run-guarded / console-output / detached-work
  client/             telemetry.ts（匿名安装心跳）/ remote-panel-contract.ts（远程壳契约）
  types/              css-modules.d.ts（CSS Modules 类型声明）
  tsdown.client.ts    client 半区打包预设（被各包构建配置 import）
  vitest-client-aliases.ts  client 单测的模块别名
  web-platform.ts     平台模块表（shell 注入的 require 白名单）
scripts/
  check-bundle.mjs    聚合 bundle 一致性守卫：依赖 / row id / engines 对齐
  check-layers.mjs    分层守卫：core / dsh / cli 之间的依赖与 import 方向
  sync-shared.mjs     shared/ → 各包生成副本的生成（不入库）与 --check 一致性/忽略审计
  version.mjs         版本单一源：check 校验 VERSION 与各 package.json 一致，
                      release 递增、改写版本文件、提交并打 tag
```

每个包内部的文件布局与命令以该包 `AGENTS.md` 和源码为准；新 core 包照抄
`packages/core/ssh-core/`，新 DSH 插件照抄 `packages/dsh/dsh-ssh/`，根文件不再罗列 `src/` 结构。

根目录另有 `VERSION`（唯一版本源）、`package.json`（workspace 根）、`pnpm-workspace.yaml`、
`pnpm-lock.yaml`、`README.md`、`AGENTS.md`（本文件）、`LICENSE`。

现状要点：

- 每个包都有自己的 `AGENTS.md`，**在 `packages/<layer>/<pkg>/**` 下优先于本文件**；
  `packages/dsh/dsh-ssh/AGENTS.md` 写得最细，可作为新插件的样板。
- workspace 按层分目录：`pnpm-workspace.yaml` 列出 `packages/core/*`、`packages/dsh/*`、
  `packages/cli/*`；`version.mjs`、`check-bundle.mjs`、`sync-shared.mjs`、`check-layers.mjs`
  与 release workflow 都按这三层发现包。
- workspace 已建立：根 `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`，
  统一用 `pnpm -r` / `pnpm --filter`；根 README 是面向用户的仓库说明。
- 版本单一源：根目录 `VERSION` 是唯一版本源，根与各包 `package.json` 必须与它一致，
  `pnpm version:check` 校验，`pnpm version:release` 发布。
- `shared/` 只服务 DSH 插件层（core 与 cli 不消费它）。各包内的 `dsh-home.ts`、`http.ts`、`loopback.ts`、
  `connection-trust.ts`、`mount-once.ts`、`tool-surface.ts`、`client/telemetry.ts` 与
  `client/contract.ts` 都是**生成副本**（文件头标注 "Do not edit this copy"），由
  `scripts/sync-shared.mjs` 按 `MANIFEST` 从 `shared/` 生成。副本**不入库**：每个包的
  `.gitignore` 已逐条忽略，`build` / `typecheck` / `test` 入口都会先按包重新生成
  （包目录下只写本包副本，写入用 tmp+rename，避免并行构建互相踩）。改共享逻辑只改
  `shared/`；`pnpm sync-shared:check` 校验副本与源一致、且每个目标都被 git 忽略。
  新增消费方时把目标路径加进 `MANIFEST`，并在该包 `.gitignore` 补同一路径。
- `dsh-remote-panel` 是唯一持有侧边栏入口的包：能力包先注册自己的入口，`remoteShell`
  出现后撤下并改为贡献一级标签页，壳卸载后各自恢复（见该包 `AGENTS.md`）。
- `packages/dsh/dsh-kube/` 已实现 context 级管理，细则见 `packages/dsh/dsh-kube/AGENTS.md`。
- 需求与设计记录放在 `.agents/notes/`，规则见下一节；新需求先落 PRD/plan，再动代码。
- macOS 上真实 sshd 的 SFTP 用例在 DSH 沙箱内会失败（sshd 自身沙箱初始化被拒：
  `sandbox_init: Operation not permitted`），需要以宿主完整权限运行；其余用例正常。

## Notes（需求与设计记录）

`.agents/notes/` 记录**代码与 AGENTS 承载不了的东西**：需求边界、为什么这样做、放弃了
什么、怎么验收。它是开发过程的记录，不是第二份规格书；与代码或本文件冲突时，以代码与
AGENTS 为准。

### 目录与命名

```
.agents/notes/<type>/<YYYY-MM-DD>/<YYYY-MM-DD>-<kind>-<slug>.md
```

- `<type>`：笔记类别，与分支类型同名。当前有 `feat`（新能力或行为变更）与 `refactor`（分层、
  拆包等不改对外行为的结构调整）；将来需要 `fixbug` 等时按同样形状新建，不混用。
- 目录 `<YYYY-MM-DD>`：该需求的**起始日期**，一个需求一个目录；目录日期与文件名前缀
  保持一致，便于按时间检索与排序。
- `<kind>`：`prd`（需求规格）或 `plan`（设计与实施）。同一 slug 的 PRD 与 plan 必须
  成对、同目录、相互链接。
- `<slug>`：与分支 `feat/<slug>` 的描述段完全一致，全小写、`-` 连接、2–5 个词
  （如 `kube-context-switcher`）；不要用中文、日期或 update / tmp 之类无信息量命名。
- 示例：`.agents/notes/feat/2026-12-03/2026-12-03-prd-kube-context-switcher.md` 与
  同目录的 `2026-12-03-plan-kube-context-switcher.md`。

### 新需求怎么放

1. 先按全局规范建分支 `feat/<slug>`；笔记 slug 直接复用分支描述，不再另起名字。
2. 开发前写 PRD：`.agents/notes/feat/<今天>/<今天>-prd-<slug>.md`，目录不存在就创建。
3. plan 在实施前或实施中补，**放进 PRD 所在的那个日期目录**；即使隔了几天，也不新建
   日期目录，避免同一需求被拆散。
4. 交付时把状态、PR 号 / 分支与验收结论回填到两份文档的头部表格，并修正与实现不一致的
   描述。
5. 成为长期规则的决策（架构不变量、安全纪律、构建门禁）必须提炼进本文件或包级
   `AGENTS.md`；notes 只解释来龙去脉，不作为规则来源。

只有 `plan` 的改动（分发、构建、流程类，没有独立 PRD）也放 `feat/<日期>/`，并在头部
「需求」栏写「无独立 PRD：<原因>」。纯机械修改、依赖升级、格式化、局部 UI 调整不写
notes。

### 文件骨架

两份文档都以头部表格开头（沿用现有笔记的写法）：

```md
| 项 | 内容 |
| --- | --- |
| 状态 | 计划（未实施）/ 实施中 / 已实现（PR #N，分支 `feat/<slug>`） |
| 日期 | YYYY-MM-DD（本文件最近一次修订） |
| 需求 | 同目录 PRD 的相对链接；PRD 自身可写「见本文件」 |
| 范围 | 本次做什么 |
| 不做 | 明确排除的项 |
```

- **PRD**：背景 → 目标与非目标 → 用户场景与需求落点 → 验收标准（AE-1…AE-n）→
  未排期。回答「做什么、为什么、怎么算完成」，不写实现细节。
- **plan**：决策记录（D-1…D-n，逐条写依据与被否方案）→ 架构与数据流 → 实施步骤 →
  风险与回滚 → 验收对照。回答「怎么落、为什么这样落」，与 PRD 的 AE 一一对应。
- 交叉引用只用**同目录相对链接**（`[plan](./2026-12-03-plan-<slug>.md)`），不写绝对
  路径、不写纯文字标题；文档改名或移动时同批修复入站链接。
- 笔记不写入凭据、私钥、口令、token、kubeconfig 原文或主机敏感地址；引用配置只写
  路径与字段名。

### 维护

- 状态必须反映现实：合并前把「计划」改成「已实现（PR #N）」并写验收结论；长期停留在
  「计划」的笔记，下次开工时先更新范围再继续。
- 一个 slug 一个目录，prd/plan 成对；推翻旧决策时新增「取代」一节并链接后继笔记，不要
  静默改写历史结论。
- `.agents/notes/` 全部入库，不写 `INDEX.md`：目录树与文件名就是索引，用 `rg` 检索。

## 总体架构与不变量

仓库分三层，依赖只能自上而下：

- **core（`packages/core/*`）**：领域逻辑。`ssh-core`、`kube-core` 各管一个能力，彼此零依赖，
  只共享 `remote-core`。core **不依赖 `@deepseek-ai/*`、不读 `DSH_HOME`、不认识任何应用**：
  存储文件、备份目录、状态文件的位置一律由应用显式传入（`new HostStore(path)`、
  `new KubeEngine(store, { dataDir, fileNames })`）；影响进程全局状态的投影（如
  `exportToHost`）在 core 默认关闭，由应用按自己的配置打开。core 以 npm 包发布，类型与
  运行时都从 `lib/` 出；工作区内通过 `source` 导出条件直接用源码做类型检查与测试。
- **DSH 插件应用（`packages/dsh/*`）**：把 core 接进 DSH——路由、Agent 工具、cordis 服务面、
  系统提示词段、Web GUI 面板，以及 Web 终端会话这类只有 DSH 传输才需要的适配。插件决定
  自己的数据位置（`$DSH_HOME/dsh-<cap>.json` 等历史文件名），对外契约不因分层改变。
  `dsh-remote-panel` 是壳，只负责侧边栏入口与一级标签；能力插件各带 host 与 client 双半区，
  彼此零 import；壳与能力之间只有运行期客户端服务 `remoteShell`，能力之间只有 `dsh<Cap>`
  服务契约；单装能力插件可用，装壳后自动合并，任何一层都不改 DSH 源码。
- **独立应用（`packages/cli/*` 及将来的其它应用目录）**：只依赖 core，不依赖 DSH SDK 或 DSH
  插件包，使用自己的数据目录，不读写 DSH 插件的文件。

`pnpm check:layers` 机检上述方向（manifest 依赖字段 + `src/`、`tests/` 的 import），并入 `pnpm lint`。

1. **一能力一 core，一应用一层适配。** 领域逻辑只写一份在 core；应用只做接入与呈现，
   不复制引擎逻辑。新能力先进 core，再由各应用薄转发。
2. **DSH 插件命名。** 包名 `@zlink-cloudtech/dsh-<cap>`（沿用现有 scope，改名须全仓统一），
   cordis 插件 id 为 `<cap>`；配套命名全部对齐：
   - HTTP 路由：`/api/dsh-<cap>/*`
   - Agent 工具：`<cap>_*`（如 `ssh_exec`、`kube_get`）
   - 跨插件服务：`dsh<Cap>`（如 `dshSsh`、`dshKube`）
   - 配置与服务面版本：`DSH_<CAP>_SERVICE` / `DSH_<CAP>_API_VERSION`
   - 用户数据：`$DSH_HOME/dsh-<cap>.json`（目录 0700、文件 0600、原子写）
   - locale 命名空间：`dsh-<cap>`，`locale/zh.json` 与 `locale/en.json` 成对
3. **能力之间禁止互相 import。** core 之间、插件之间都一样，包括 `src/**`、`lib/**` 与深路径
   导出。复用只有两条路：编译期走 `remote-core`，运行期走 cordis service 契约。相对路径不得
   越出包目录（测试复用 core 的 `tests/helpers/` 夹具除外）。
4. **服务契约 import-free。** 每个包用一份独立的服务契约发布，契约文件不 import 任何
   实现；消费方**同形重述**类型，按服务名 `inject`，不得 import 发布方的源码。契约只
   交出公开字段，凭据、私钥路径、kubeconfig 原文、`proxyCommand` 原文等永不出现；给
   投影加字段等于改契约，同批更新测试断言。新能力先进引擎，再由服务面薄转发，不在
   服务面复制逻辑或加消费方特例。
5. **双半区插件。** host 半区 `exports "."` 跑在 DSH 宿主进程（引擎、路由、工具、服务面），
   client 半区 `exports "./client"` 跑在 Web GUI（面板、locale、设置绑定）。清单里的
   `dsh.bundle.patch` 指向本包 patch，以 profile bundle 层挂载，不改 DSH 源码。
   client 半区只导出 cordis 装载所需的值与类型；UI 注册失败只降级并 `console.warn`，
   绝不 throw 拖垮整个 GUI 启动。client 半区对 core 只做 `import type`，构建产物不得含
   core 运行时代码。
6. **生命周期统一走 `sync()`。** 总开关、路由、工具、系统提示词段、服务面在同一处按配置
   挂载/撤走；所有 Config 字段用 `schemastery` 的 `.volatile()`，经
   `loader/volatile-update` 热更新，不靠重挂载。停用即释放依赖方的 inject 作用域。
7. **公共设施分两处放。** 与宿主无关的（0600 原子写、~ 展开等）进 `remote-core`；只有 DSH
   插件用得到的（loopback / host `connection` 准入、HTTP body、mountOnce、tool-surface、
   client 契约与心跳）留在 `shared/` 生成副本。两者都**不得**依赖任何能力包，也不塞进只有
   某一个能力用得到的逻辑（那属于该能力的 core）。提取前先有两个真实消费方。

## 新增一个远端能力

动手前先按「Notes」写 PRD 与 plan。一个能力至少交付一个 core 包和一个 DSH 插件；CLI 子命令
按需求另加。

**core 包（照抄 `packages/core/ssh-core/`）**：包名 `@zlink-cloudtech/<cap>-core`，只依赖
`remote-core` 与第三方库；所有文件路径由构造参数传入；导出 `.`（引擎与存储）与
`./protocol`（纯类型，供插件 client 半区 `import type`）；单测覆盖 store、engine 与边界。

**DSH 插件（照抄 `packages/dsh/dsh-ssh/`）**，逐项确认：

1. **命名对齐。** 包名 `@zlink-cloudtech/dsh-<cap>`、插件 id `<cap>`、路由
   `/api/dsh-<cap>/*`、工具 `<cap>_*`、服务 `dsh<Cap>`、数据 `$DSH_HOME/dsh-<cap>.json`、
   locale 命名空间 `dsh-<cap>`，一次对齐不另起名字。
2. **双半区。** host 半区跑宿主进程，client 半区跑 Web GUI；`dsh.bundle.patch` 指向本包
   patch，以 profile bundle 层挂载。
3. **单一生命周期。** 插件入口用 `apply` + `mountOnce`，总开关、路由、工具、提示词段与
   服务发布都收在 `sync()` 里。
4. **分层职责。** 引擎与存储在 core；插件把 `DSH_HOME` 下的路径传给 core；routes 每个入口先准入、缺失或拒绝时回退严格 loopback；tools 只操作 GUI 里
   配置过的对象；client 先注册自带入口，再向 `remoteShell` 贡献页面，失败只降级。
5. **测试与交付物。** 覆盖 store、engine、工具投影、服务面无机密字段、路由准入；双语
   README + i18n 清单、icon、LICENSE、包级 `AGENTS.md` 一并交付。
6. **共享设施。** 消费 `shared/**` 时把生成副本路径加进 `scripts/sync-shared.mjs` 的
   `MANIFEST`，并在该包 `.gitignore` 补同一路径；副本不入库，由 `build` 前自动生成。
7. **登记进聚合包。** 同批把新包写进 `packages/dsh/dsh-remote/package.json` 的 `dependencies`
   与 `cordis.patch.yml`（row id 用 `remote-*` 命名空间，不复用本包自己的 row id），再跑
   `pnpm check:bundle`；`dsh.engines.dsh` 与其他包保持一致。

## 安全纪律（全仓适用）

- 凭据只存在用户主目录的 0600 私有文件；按 ssh-skill 的同一信任模型明文保存，不为"脱敏"
  而加密，也不把该路径写进日志、对话或错误信息。表单里"编辑时留空即保留旧值"只用于真正
  的 secret 字段，地址串、路径等非凭据字段不是 secret，照常提交。
- 网络面先准入后处理：host `connection` 决策可用则采用，缺失或拒绝回退严格 loopback；
  本地监听只绑 `127.0.0.1`。远程访问靠宿主自身的 `--trusted-host` 配置，不靠转发头。
- 凡以宿主进程权限读写本机文件或派生进程的能力（上传下载、代理命令、凭据文件写入、任意
  本地路径），要在 README 与工具描述里写明影响范围；命令输出原样返回，可能带回远端密钥，
  Agent 使用前先确认。
- Agent 不能创建或修改远端对象与凭据；对象未配置时先引导用户去 GUI，不得臆造。
- 删除对象或修改连接型字段后，要立即关闭相关池化连接、隧道与活动会话并失效缓存；后续
  操作按新配置重连，绝不复用旧凭据建立的连接。
- 不静默降级：依赖解析不到、认证失败或结果未获确认时报错并保留现状，不得降级成「看起来
  成功」。宁可失败，不可假装成功。

## 新增一个应用

新应用（如 MCP server）放进与 `packages/cli/` 平级的新层目录，或作为 `packages/cli/` 下的
新包。同批把新层目录写进 `pnpm-workspace.yaml`、`scripts/check-layers.mjs` 的 `LAYERS` 与
规则、`scripts/version.mjs` 的发现逻辑和 release workflow 的 manifest 通配。应用只依赖 core，
使用自己的数据目录；与 DSH 插件共享数据必须是显式的用户选择，不得默认读写 `$DSH_HOME`。

## 构建与验证

```sh
pnpm install
pnpm lint                 # 等价于 CI 的 lint job：typecheck + 四项一致性校验
pnpm -r typecheck
pnpm -r test
pnpm build                # 根脚本先整仓 sync-shared，再 pnpm -r build
pnpm sync-shared:check   # 副本与 shared/ 一致，且均被 git 忽略
pnpm version:check       # 各包版本是否与根 VERSION 一致
pnpm check:bundle        # 聚合 bundle 的依赖 / row id / engines 是否对齐
pnpm check:layers        # core / dsh / cli 的依赖与 import 方向
```

- 生成副本不入库：`pnpm -r build/typecheck/test` 与各包 `pnpm --filter ... <task>` 都会
  先跑 `scripts/sync-shared.mjs`（在包目录下只同步本包），干净 clone 无需手工准备。
  根 `pnpm build` 在转发给 `pnpm -r build` 之前先在仓库根跑一次整仓 sync，覆盖
  MANIFEST 里尚未被任何包脚本触达的目标，避免漏生成副本。
- CI 与发布：`.github/workflows/ci.yml` 在 PR 与 main push 跑 lint → build → test；test
  固定 macOS runner，并先检查 `/usr/sbin/sshd`，保证真实 sshd 用例不会静默跳过。
  `.github/workflows/release.yml` 由 tag `v*.*.*` 或手动 dispatch（输入 `vX.Y.Z`）触发：
  校验 tag = `vVERSION`、`pnpm version:check`、`pnpm build`，把 npm 上尚不存在的版本
  按依赖拓扑发布（`NPM_TOKEN`，同版本跳过），最后创建 GitHub Release。发布只在 release
  workflow 发生；main 的 CI 绿是发布前提，release 不重复跑 lint/test。
- 单包跑：`pnpm --filter @zlink-cloudtech/<pkg> <task>`（`test` / `typecheck` /
  `build`）；各包的具体命令与用例说明以该包 `AGENTS.md` 为准。
- core 包导出带 `source` 条件指向 `src/`：插件与 CLI 的 `tsconfig.json`（`customConditions`）
  和 vitest（`shared/vitest-client-aliases.ts` 的 `CORE_SOURCE_CONDITIONS`）据此直接用源码，
  `tsconfig.build.json` 清空该条件，所以 `pnpm build` 按依赖拓扑先构建 core 再构建应用。
  插件发布后以包名依赖 core（`workspace:^` 由 `pnpm publish` 改写为版本号）。
- TypeScript ESM，Node `^24.22.3 || >=26.13.1`，pnpm `12.23.0`；类型用 `tsgo --noEmit`
  与 `tsc -b` 产出；插件用 `tsdown` 产出双半区（`lib/index.js` + `lib/client.js`），core 产出
  `lib/index.js`（及 `lib/protocol.js`），CLI 产出 `lib/bin.js`。
- 根 `devDependencies` 里的 `tsdown`、`lightningcss` 是 `shared/tsdown.client.ts` 的
  构建期依赖（Node 从 `shared/` 向上解析到根 `node_modules`）；`@typescript/native-preview`
  提供各包 `typecheck` 脚本调用的 `tsgo`。
- `@deepseek-ai/dsh-error` / `dsh-launch-environment` / `dsh-sandbox` 放在根
  devDependencies 是**上游发布缺依赖的补救**（`dsh-llm`、`dsh-tools` 的运行时 import 在其
  自身 manifest 里没有声明），不要当成无用依赖删掉。
- 真实 sshd 用例会启动 `/usr/sbin/sshd`；在 DSH 沙箱内 macOS sshd 的
  `sandbox_init` 会被拒绝（`ECONNRESET`），这类用例要以宿主完整权限运行，不能据此判定
  代码回归。
- 新依赖优先官方 `@deepseek-ai/*` SDK；引入第三方运行时依赖要在 PR/提交说明里写理由。
- 版本唯一源是根目录 `VERSION`：根 `package.json` 与每个 `packages/<layer>/*/package.json`
  必须与它一致，脚本按层目录自动发现，新增包无需登记。改版本走
  `pnpm version:release <major|minor|patch|x.y.z>`：它复用同一套一致性校验（不一致直接
  失败、不自动修复），只提交版本文件，打 annotated tag `vX.Y.Z`，不 push、不自动回滚。
  手改单个 `package.json` 会让 `pnpm version:check` 失败。
- 改了 client 半区要在运行中的 Web GUI（`http://127.0.0.1:3080`）刷新验证；只有同时在
  DSH checkout 里跑 `pnpm run dev:web` 时 client 插件才会热更新，其余情况需重新构建。
- 提交前 `lint` / `test` / `build` 全绿（`lint` 已包含 `typecheck` / `sync-shared:check` /
  `version:check` / `check:bundle` / `check:layers`）；不要提交 `node_modules`、`lib/` 构建产物、生成副本或
  本地数据文件（根与各包的 `.gitignore` 已覆盖）。

## 文档与协作

- 双语 README 成对维护，编辑任一侧后同步另一侧并更新 `README.i18n.yaml` 的 blob 哈希。
- 改 `shared/**` 后重跑 `build`（或 `pnpm sync-shared`）重新生成副本；副本已被
  `.gitignore` 忽略，不要提交也不要手改；`sync-shared:check` 会同时校验内容与忽略覆盖。
- 行为或契约变更要同批改：包级 `AGENTS.md`、README（含"已知限制"）、提示词文本、
  locale 字典、服务面测试。只改代码不改文档视为未完成。
- 包内细则只写进该包 `AGENTS.md`，不回流本文件；本文件只沉淀跨包规则。
- 新需求先按「Notes」把 PRD 与 plan 写进 `.agents/notes/feat/<日期>/`，交付时回填状态；
  notes 不替代本文件与 README，长期规则要提炼到这两个面。
- 跨包改动先在 core（`remote-core` 或对应能力的 core）或服务契约层落地，再让各应用消费；
  不要在两个包里各抄一份存储、准入或输出格式化代码。
- 本文件描述仓库级约定；包内更具体的约定写进各包 `AGENTS.md`，冲突时以更具体者为准。