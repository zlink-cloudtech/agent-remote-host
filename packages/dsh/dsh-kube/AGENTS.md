# AGENTS.md — dsh-kube

Kubernetes **context 级**管理插件：登记 kubeconfig 路径、读合并视图的 `current-context`、
经确认把当前 context 切到另一个。集群内部的一切操作（资源浏览、日志、exec、apply manifest、
扩缩容）都**不在**本插件范围内。

## 与 kube-core 的分工

- 登记存储、kubeconfig 合并读取、kubectl 调用、保真写入与备份回滚、激活（状态文件、宿主环境
  投影、shell 钩子）都在 `packages/core/kube-core`，本包以包名 `@zlink-cloudtech/kube-core`
  依赖它；下文的写入不变量、激活与秘密规则同样约束 core，改动先落 core，本包只做接入。
- 本包只留 DSH 适配：`src/index.ts`、`src/routes.ts`、`src/tools.ts`、`src/service.ts`、
  `src/data-paths.ts` 与 client 半区。`data-paths.ts` 把 `dataDir` 设为 `$DSH_HOME`，并沿用
  历史文件名 `dsh-kube.json` / `dsh-kube.active` / `kube-backups/` / `kube-profile-backups/`，
  已安装的 shell 钩子继续读同一个状态文件，不得改名。
- core 的 `exportToHost` 默认关闭；本包必须把配置值（默认开）显式传给 `KubeEngine`。
- `src/protocol.ts` 只放 `KUBE_API` 路由常量；领域类型从 `@zlink-cloudtech/kube-core/protocol`
  类型转出。假 kubectl 夹具在 core 的 `tests/helpers/fake-kubectl.ts`。

## 唯一事实来源

- kubeconfig 文件是唯一事实来源。插件只登记**路径**，不复制、不合并、不写回其它字段。
- 存储 `$DSH_HOME/dsh-kube.json`（目录 0700、文件 0600、tmp + rename 原子写）；只存
  `id / name / kubeconfigPaths / description` 与顶层 `activation`（激活状态）；`current-context`
  永远从文件读，绝不缓存为真相。
- 合并视图 = `KUBECONFIG` 环境变量（`path.delimiter` 拼接）。激活时投影到 DSH 宿主
  `process.env.KUBECONFIG`（`exportToHost`）、`$DSH_HOME/dsh-kube.active` 与可选终端钩子；
  kubectl 子进程也用它。
- MVP **不连集群**：读取与切换都只走 `kubectl config`，不访问 API Server、不触发 exec 认证插件。

## 终端激活（投影，不再是每次写 profile）

- 同一时刻只允许一个**激活集群**：`dsh-kube.json` 顶层 `activation` 记录 clusterId、effector
  （新记录一律 `manual`；旧版 `shell-profile` 记录只读兼容）、解析后的文件列表与 activatedAt。
  激活状态由 store 拥有；状态文件、宿主环境与钩子块都是可验证的投影。
- 只有**有效激活**的集群才显示 current 并允许 apply/restore：有记录、集群存在、解析出的文件与
  记录一致。未激活返回 `E_CLUSTER_NOT_ACTIVE`，失效返回 `E_ACTIVATION_DRIFT`（`cluster-missing`
  / `files-changed`）。
- 激活写 `$DSH_HOME/dsh-kube.active`（0600，tmp + rename，一行 `files.join(delimiter)`），并设置
  宿主 `process.env.KUBECONFIG`（`exportToHost` 默认开）。停用清状态文件并还原宿主环境：只有当前值
  仍等于插件上次写入的值才还原，否则只告警不覆盖。**激活/停用绝不写 shell profile**。
- 宿主环境在 `sync()`（启动时与 volatile 更新时）按记录自愈：`engine.syncProjection()` 重写状态
  文件并 apply/restore；关闭 `exportToHost`、禁用插件、卸载时调用 restore。`dispose()` 也还原。
- **终端钩子**是一次性、显式安装的受管理块（marker `# >>> dsh-kube hook (v1) >>>`）：zsh 写
  `${ZDOTDIR:-~}/.zshenv`（不存在可新建 0644），bash 写 `~/.bashrc`，fish 写 `config.fish`；
  `shellProfilePath` 是钩子目标覆盖。块只 `read` 状态文件（纯文本，绝不 source/eval），在值
  变化时导出/清除 `KUBECONFIG`，用 `__DSH_KUBE_SYNCED` 避免子 shell 覆盖父 shell 的手动值。
  安装/卸载走 `installHook`/`uninstallHook`：快照校验、0600 备份、原子写、单块校验；多块或残缺
  一律 `E_PROFILE_AMBIGUOUS`。加载/停用/卸载插件不自动改钩子文件。
- 旧版 `export KUBECONFIG` 块（`active cluster (v1)`）仍可识别：`status.legacy` 报告它，
  `deactivate` 按旧快照移除，`installHook(profile?, legacy?)` 在写钩子后按 legacy 快照迁移掉它。
- profile 路径只来自插件配置 `shellProfilePath` 或宿主自动识别；绝不接受 HTTP 请求指定写目标。
- 真实 rc 文件只允许在用户显式点击安装/迁移/停用时写入；测试必须用临时文件，绝不读写真实
  `~/.zshenv` / `~/.zshrc`。

## 写入不变量（违反即事故）

写操作只允许改一个字段：`current-context`。每次写入必须按顺序完成：

1. 幂等检查（目标等于当前 → 直接成功，不写文件、不备份）；
2. 快照校验（读取时的 mtime/size/sha256 与当前一致，否则 `E_STALE_FILE`，绝不覆盖）；
3. 目标 context 必须存在于合并视图（`E_CONTEXT_NOT_FOUND`）；
4. 备份写入文件到 `$DSH_HOME/kube-backups/<clusterId>/`（0700/0600，保留 10 份）；
5. 保真替换：只替换顶层 `current-context` 行（保留行尾注释、CRLF、其余字节），命中多行则
   `E_AMBIGUOUS`，缺失则追加；
6. 临时文件双校验：`kubectl config current-context --kubeconfig <tmp>` 必须等于目标，
   `kubectl config view --kubeconfig <tmp> -o json` 必须成功；
7. 原子 rename 覆盖，随后回读合并视图；不一致立即用备份覆盖回写并报 `E_APPLY_FAILED`。

不要改用 `kubectl config use-context` 写文件：它会把整份文件解析后重新序列化，丢注释、丢未知
顶层字段（kubectl 1.33.9 实测）。它只用于读取与校验。

写入落点永远是合并列表的**第一个存在的文件**（kubectl 的读与写都以它为准，已实测）；不要写第二个文件。

## 秘密与暴露面

- kubeconfig 路径是面板专用元数据：只能出现在 `/api/dsh-kube/*` 的本机响应里；
  **不得**进入 `dshKube` 服务面、`kube_list_contexts` 输出、日志或错误文本。
- 终端 profile/钩子路径、状态文件、export 值与激活记录同样只属于面板/本机路由；服务面与工具
  只给 `active: boolean` 与 context 名称。激活后 agent 的 shell 能看到 kubeconfig 路径并直接运行
  kubectl（这是需求本身），但插件仍不新增写工具。
- token、证书、client-key、exec 插件命令、kubeconfig 原文一律不外露；备份同样按凭据对待。
- 错误信息可以带 kubectl stderr，但不得附带文件内容；输出截断后标明截断。
- Agent 只能只读：工具面固定为 `kube_list_contexts`，不新增写工具。切换 context 改变用户全局
  环境，必须由人在 GUI 确认。

## 运行面

- `/api/dsh-kube/*` 先采用宿主 `connection` 决策，缺失或拒绝时回退严格 loopback
  （复用 `shared/` 生成的 `src/connection-trust.ts` / `src/loopback.ts` 副本，副本不入库）；
  转发头本身不放行。
- 命令一律 argv 数组 + `spawn`，绝不拼 shell；kubectl 路径来自配置，默认 `kubectl`。
- 同集群写入串行，读并发上限 4；默认超时 10s（`commandTimeoutMs`）。
- 目录扫描只收 kubeconfig 扩展名并按字典序，避免目录里的 README 让 kubectl 整体解析失败。
- 删除集群或改路径：立即失效该集群缓存并 abort 在途请求；删除只删登记项，不动任何文件。

## 面板

- 通过客户端服务 `remoteShell` 向 `dsh-remote-panel` 贡献 `kube` 标签（order 20）；
  壳缺席时回退注册自己的侧边栏入口（id `kube`、order 50）。
 契约只用 `src/client/contract.ts` 的生成副本（源在 `shared/client/remote-panel-contract.ts`；
  副本不入库、由 build 前重建，不要手改或提交），不 import 壳或其它能力包。
- 选中集群 / context 等视图状态放在 `src/client/panel/controller.ts`：布局只在面板选中时挂载页面。
- 409 `E_STALE_FILE` 必须提示「文件已被外部修改」并刷新，不得自动重试写入。
- 接口 404 有两种原因，面板必须分开：探针 `GET /api/dsh-kube/clusters` 也 404 → 插件未启用；
  探针正常 → 宿主半区缺该端点（重建后没重启 DSH），提示重启而不是「未启用」。客户端新增端点
  时不要退回「404 即未启用」的旧假设。
- 侧栏状态点表示**激活状态**（绿 = 有效激活，红 = 激活异常，灰 = 未激活）；kubeconfig 文件
  健康度在详情页的文件列表（路径 + 状态列：正常/缺失/不可读/目录为空/生效文件），不再用状态点
  表达。

## 测试

- 单测一律用临时目录 + **假 kubectl** 脚本（按 argv 输出 JSON / 改写指定文件 / 输出 stderr），
  不依赖真实集群；真实用例以环境变量 opt-in。
- 必须覆盖：多文件合并与写目标、目录扫描、去重、保真替换的字节级不变、重复键拒绝、CRLF、
  幂等、stale 409、回读不一致回滚、备份 0600 与裁剪、restore、名称唯一、服务面无路径、
  工具只读、路由准入 403；宿主环境 apply/restore/外部改动不覆盖、状态文件 0600 与校验、
  文件列表漂移与 cluster-missing、旧 shell-profile 记录停用与迁移、钩子块渲染/安装/更新/卸载/
  多块拒绝/stale、真实 zsh（ZDOTDIR）与 bash（BASH_ENV）钩子执行、激活集群删除/改路径拒绝、
  服务面与工具无 profile/export。
- 契约或字段变更同批改：`tests/service.test.ts` 的「不含路径与凭据」断言、README、本文。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/kube-core test
pnpm --filter @zlink-cloudtech/dsh-kube test
pnpm --filter @zlink-cloudtech/dsh-kube typecheck
pnpm --filter @zlink-cloudtech/dsh-kube build
pnpm sync-shared:check
```

`src/` 下的生成副本被本包 `.gitignore` 忽略，由脚本在每条命令前重建；`pnpm sync-shared:check`
同时校验内容一致与忽略覆盖。