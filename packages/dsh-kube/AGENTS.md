# AGENTS.md — dsh-kube

Kubernetes **context 级**管理插件：登记 kubeconfig 路径、读合并视图的 `current-context`、
经确认把当前 context 切到另一个。集群内部的一切操作（资源浏览、日志、exec、apply manifest、
扩缩容）都**不在**本插件范围内。

## 唯一事实来源

- kubeconfig 文件是唯一事实来源。插件只登记**路径**，不复制、不合并、不写回其它字段。
- 存储 `$DSH_HOME/dsh-kube.json`（目录 0700、文件 0600、tmp + rename 原子写）；只存
  `id / name / kubeconfigPaths / description`；`current-context` 永远从文件读，绝不缓存为真相。
- 合并视图 = `KUBECONFIG` 环境变量（`path.delimiter` 拼接），只传给 kubectl 子进程，不改宿主环境。
- MVP **不连集群**：读取与切换都只走 `kubectl config`，不访问 API Server、不触发 exec 认证插件。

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

## 测试

- 单测一律用临时目录 + **假 kubectl** 脚本（按 argv 输出 JSON / 改写指定文件 / 输出 stderr），
  不依赖真实集群；真实用例以环境变量 opt-in。
- 必须覆盖：多文件合并与写目标、目录扫描、去重、保真替换的字节级不变、重复键拒绝、CRLF、
  幂等、stale 409、回读不一致回滚、备份 0600 与裁剪、restore、名称唯一、服务面无路径、
  工具只读、路由准入 403。
- 契约或字段变更同批改：`tests/service.test.ts` 的「不含路径与凭据」断言、README、本文。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/dsh-kube test
pnpm --filter @zlink-cloudtech/dsh-kube typecheck
pnpm --filter @zlink-cloudtech/dsh-kube build
pnpm sync-shared:check
```

`src/` 下的生成副本被本包 `.gitignore` 忽略，由脚本在每条命令前重建；`pnpm sync-shared:check`
同时校验内容一致与忽略覆盖。
