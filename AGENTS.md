# AGENTS.md — dsh-remote

给 DSH（DeepSeek Harness）补齐**远端能力**的插件仓库：让 Web GUI 与 Agent 能操作
远端主机。当前覆盖 SSH 与 Kubernetes（kubeconfig），后续同类能力按同一套模式扩展。

一句话原则：**一个远端能力 = 一个独立插件包；能力之间零源码依赖；公共设施单独成包。**

## 仓库结构

```
packages/
  dsh-ssh/           主机管理 / Web 终端 / SFTP / 端口转发 / 集群执行 +
                     6 个 Agent 工具 + dshSsh 服务面（向远程壳贡献 SSH 页）
  dsh-kube/          kubeconfig context 管理：集群登记 / 当前 use-context /
                     保真切换（备份 + 回读校验 + 撤销）+ kube_list_contexts（只读）
                     + dshKube 服务面（向远程壳贡献 K8s 页）
  dsh-remote-panel/  远程 UI 壳：唯一侧边栏入口 + 一级标签 SSH | K8s；
                     客户端服务 remoteShell 供能力包贡献页面
  dsh-remote-core/   按需提取的公共包（尚未创建）
shared/              Host 侧共享源码 + client 构建预设（唯一事实源）
  host/              dsh-home / http / loopback / connection-trust / mount-once /
                     tool-surface / pair-access / run-guarded / console-output / detached-work
  client/            telemetry.ts（匿名安装心跳）/ remote-panel-contract.ts（远程壳契约）
  tsdown.client.ts   client 半区打包预设（被各包 tsdown.config.ts import）
  web-platform.ts    平台模块表（shell 注入的 require 白名单）
scripts/             sync-shared.mjs 等仓库脚本
```

现状要点：

- `packages/dsh-ssh/AGENTS.md` 是该包的权威细则，**在 `packages/dsh-ssh/**` 下优先于本文件**。
- workspace 已建立：根 `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`，
  统一用 `pnpm -r` / `pnpm --filter`；根 README 描述仓库结构。
- `shared/` 已从 dsh-web 迁入。各包内的 `dsh-home.ts`、`http.ts`、`loopback.ts`、
  `connection-trust.ts`、`mount-once.ts`、`tool-surface.ts`、`client/telemetry.ts` 都是
  **生成副本**（文件头标注 "Do not edit this copy"），由 `scripts/sync-shared.mjs` 按
  `MANIFEST` 从 `shared/` 同步。改共享逻辑只改 `shared/`，再跑 `pnpm sync-shared` 提交
  生成副本；`pnpm sync-shared:check` 校验漂移。新增消费方时把目标路径加进 `MANIFEST`。
- `dsh-remote-panel` 是唯一持有侧边栏入口的包：能力包先注册自己的入口，`remoteShell`
  出现后撤下并改为贡献一级标签页，壳卸载后各自恢复（见该包 `AGENTS.md`）。
- `packages/dsh-kube/` 已实现 context 级管理（见下节）；新增同类能力按 dsh-ssh/dsh-kube
  的骨架复制，并同时补 `shared/` 的消费目标与 `remoteShell` 贡献。
- macOS 上真实 sshd 的 SFTP 用例在 DSH 沙箱内会失败（sshd 自身沙箱初始化被拒：
  `sandbox_init: Operation not permitted`），需要以宿主完整权限运行；其余用例正常。

## 架构不变量

1. **一能力一包。** 包名 `@zlink-cloudtech/dsh-<cap>`（沿用现有 scope，改名须全仓统一），
   cordis 插件 id 为 `<cap>`；配套命名全部对齐：
   - HTTP 路由：`/api/dsh-<cap>/*`
   - Agent 工具：`<cap>_*`（如 `ssh_exec`、`kube_get`）
   - 跨插件服务：`dsh<Cap>`（如 `dshSsh`、`dshKube`）
   - 配置与服务面版本：`DSH_<CAP>_SERVICE` / `DSH_<CAP>_API_VERSION`
   - 用户数据：`$DSH_HOME/dsh-<cap>.json`（目录 0700、文件 0600、原子写）
   - locale 命名空间：`dsh-<cap>`，`locale/zh.json` 与 `locale/en.json` 成对
2. **能力包之间禁止互相 import。** 包括 `src/**`、`lib/**` 与深路径导出。复用只有两条路：
   编译期走公共包，运行期走 cordis service 契约。
3. **服务契约 import-free。** 每个包用一份独立的 `src/service.ts` 发布契约；消费方
   **同形重述**类型，按服务名 `inject`，不得 import 发布方的源码。契约只交出公开字段，
   凭据、私钥路径、kubeconfig 原文、`proxyCommand` 原文等永不出现；给投影加字段等于改契约，
   同批更新测试断言。新能力先进引擎，再由服务面薄转发，不在服务面复制逻辑或加消费方特例。
4. **双半区插件。** host 半区 `exports "."` 跑在 DSH 宿主进程（引擎、路由、工具、服务面），
   client 半区 `exports "./client"` 跑在 Web GUI（面板、locale、设置绑定）。`package.json`
   的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，以 profile bundle 层挂载，不改 DSH 源码。
   client 半区只导出 cordis 装载所需的值与类型；UI 注册失败只降级并 `console.warn`，
   绝不 throw 拖垮整个 GUI 启动。
5. **生命周期统一走 `sync()`。** 总开关、路由、工具、系统提示词段、服务面在同一处按配置
   挂载/撤走；所有 Config 字段用 `schemastery` 的 `.volatile()`，经
   `loader/volatile-update` 热更新，不靠重挂载。停用即释放依赖方的 inject 作用域。
6. **公共包只放与领域无关的设施。** 可提取项：0600 原子 JSON 存储、loopback / host
   `connection` 准入、输出截断、错误归一、工具结果格式、locale / settings 绑定等。
   公共包**不得**依赖任何能力包，也不塞进只有某一个能力用得到的逻辑（那属于该能力包）。
   提取前先有两个真实消费方，避免为复用而抽象。

## 新增一个远端能力包

按 dsh-ssh 的形状搭骨架，逐项确认：

- `package.json`：`type: module`、`engines.node`、`dsh.engines.dsh`、`dsh.bundle.patch`、
  `dsh.client.inject` / `platform`、`main` / `types`、`exports`（`.`、`./client`、`./src/*`、
  locale、`package.json`）、`files`；公共包用 `workspace:^` 引用。
- `cordis.patch.yml`：`insert` 一行 `id: <cap>` + `name: '@zlink-cloudtech/dsh-<cap>'`。
- `src/index.ts`：`name` / `inject` / `Config` / `apply`（用 `mountOnce` 防重复挂载）/
  `sync()` / 服务发布；不把挂载时机散落到模块顶层。
- `src/engine/`：领域逻辑，不 import HTTP、React 或 DSH 客户端包；可单测。
- `src/store.ts`：用户数据读写，路径只来自 `DSH_HOME`，权限与原子写照 dsh-ssh。
- `src/routes.ts`：`/api/dsh-<cap>/*`；每个入口先做准入（host `connection` 决策，缺失或
  拒绝时回退**严格 loopback**，转发头本身不放行）；确需 WebSocket 时再注册 upgrade，
  并把会话表随路由注销一并 dispose。
- `src/tools.ts` + `src/tool-surface.ts`：Agent 工具与提示词段。工具名 `<cap>_*`，描述写清
  读/写、影响范围与确认要求；工具只能操作用户在 GUI 里配置过的对象。
- `src/client/`：优先向 `remoteShell` 贡献一级标签页（壳缺席时回退注册自己的
  `sidebar.panellist` 行 + keyed `main` 页 + `ctx.layout.selectPanel`）；选中态等
  跨挂载状态放 `panel/controller.ts`；文案进 `locales.ts` 与 `locale/*.json`。
- `tests/`：vitest。至少覆盖 store、engine、工具投影、服务面字段、路由准入/loopback 围栏；
  client 组件用 `.tsx` + jsdom。服务面"不含机密"要有逐字段断言。
- `README.md` + `README.zh.md` + `README.i18n.yaml`、`icon.svg`、`LICENSE`、包级
  `AGENTS.md`（写该包特有的安全模型与已知限制）。
- 若消费 `shared/host/**` 或 `shared/client/telemetry.ts`，把该包的生成副本路径加进
  `scripts/sync-shared.mjs` 的 `MANIFEST`，再跑 `pnpm sync-shared`。

## Kubernetes 能力（dsh-kube）

- **kubeconfig 是唯一配置来源。** 只登记路径（可多条，文件或目录），context 是操作单位，
  等价于 SSH 的主机别名；不复制、不合并、不新建 context，也不在插件目录另存凭据。
- **只写 `current-context`，且必须保真。** 切换 context 只能替换顶层那一行（保留注释、
  CRLF、其余字节），先做快照校验与备份，临时文件经 kubectl 双校验后原子替换，再回读合并
  视图；失败立即用备份回写。不要用 `kubectl config use-context` 写文件（它会整文件重写，
  丢注释与未知字段）。
- **写入落点是合并列表第一个存在的文件**（kubectl 的读与写都以它为准，已实测）。
- **只投影公开字段。** 集群、context、user 名称与当前 context 可以给模型和服务面；token、
  client-key、client-cert、exec 插件参数、kubeconfig 原文与路径一律不交给模型、日志、
  `dshKube` 服务面或工具输出。测试逐字段钉住这条。
- **MVP 不连集群。** 读 context 与切换 context 都走 `kubectl config`，不访问 API Server、
  不触发 exec 认证插件；资源浏览 / 日志 / exec / apply manifest 均未排期。
- Agent 工具固定为只读的 `kube_list_contexts`；不提供切换工具，切换 context 改变用户全局
  环境，必须由人在 GUI 确认。

## 安全纪律（全仓适用）

- 凭据只存在用户主目录的 0600 私有文件；按 ssh-skill 的同一信任模型明文保存，不为"脱敏"
  而加密，也不把该路径写进日志、对话或错误信息。表单里"编辑时留空即保留旧值"只用于真正
  的 secret 字段，地址串、agent 路径、kubeconfig 路径不是 secret，照常提交。
- 网络面先准入后处理：host `connection` 决策可用则采用，缺失或拒绝回退严格 loopback；
  本地监听只绑 `127.0.0.1`。远程访问靠宿主自身的 `--trusted-host` 配置，不靠转发头。
- 以宿主权限执行/读写的操作（上传下载、ProxyCommand、kubeconfig 写入、本地路径读写）要在
  README 与工具描述里写明；命令输出原样返回，可能带回远端密钥，Agent 使用前先确认。
- Agent 不能创建或修改主机 / context / 凭据；对象未配置时先引导用户去 GUI，不得臆造。
- 删除对象或修改连接字段（host/port/user/auth/proxyJump/proxyCommand/forwardAgent、
  kubeconfig 路径）要立即关闭相关池化连接、隧道与活动会话、失效 kube 缓存；后续操作按新
  配置重连，绝不复用旧凭据建立的连接。
- 不静默降级：转发 agent 解析不到就报错掉线；关闭终端标签未获确认就保留标签并回报错误；
  kube 认证失败就原样抛出。宁可失败，不可假装成功。

## 构建与验证

```sh
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm -r build
pnpm sync-shared:check   # 生成副本是否与 shared/ 一致
```

- 包内单跑：`pnpm --filter @zlink-cloudtech/dsh-ssh test`（store + 引擎单测，内嵌 ssh2
  Server + 真实 sshd）、`pnpm --filter @zlink-cloudtech/dsh-ssh build`。
- TypeScript ESM，Node `^24.22.3 || >=26.13.1`，pnpm `12.23.0`；类型用 `tsgo --noEmit`
  与 `tsc -b` 产出，运行产物用 `tsdown` 产出双半区（`lib/index.js` + `lib/client.js`）。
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
- 改了 client 半区要在运行中的 Web GUI（`http://127.0.0.1:3080`）刷新验证；只有同时在
  DSH checkout 里跑 `pnpm run dev:web` 时 client 插件才会热更新，其余情况需重新构建。
- 提交前 `test` / `typecheck` / `build` / `sync-shared:check` 全绿；不要提交
  `node_modules`、`lib/` 构建产物或本地数据文件（根与各包的 `.gitignore` 已覆盖）。

## 文档与协作

- 双语 README 成对维护，编辑任一侧后同步另一侧并更新 `README.i18n.yaml` 的 blob 哈希。
- 改 `shared/**` 后跑 `pnpm sync-shared` 并把生成副本一起提交；只改生成副本会被
  `sync-shared:check` 判为漂移。
- 行为或契约变更要同批改：包级 `AGENTS.md`、README（含"已知限制"）、提示词文本、
  locale 字典、服务面测试。只改代码不改文档视为未完成。
- 跨包改动先在 `dsh-remote-core` 或服务契约层落地，再让各能力包消费；不要在两个包里各抄
  一份存储、准入或输出格式化代码。
- 本文件描述仓库级约定；包内更具体的约定写进各包 `AGENTS.md`，冲突时以更具体者为准。
