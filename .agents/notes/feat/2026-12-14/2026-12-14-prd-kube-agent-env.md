# Kubernetes 激活对 agent 非交互 shell 生效（PRD）

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #6，分支 `feat/kube-agent-env`） |
| 日期 | 2026-12-14 |
| 需求 | 见本文件 |
| 范围 | 激活投影到 DSH 宿主 `process.env`、`$DSH_HOME/dsh-kube.active` 与一次性终端钩子；旧 shell-profile 记录兼容与迁移；`exportToHost` 开关 |
| 不做 | 内置终端、资源浏览、自动改 `$BASH_ENV`、多个钩子目标同时安装、Agent 写工具 |

## 1. 背景

旧方案（[2026-12-04 plan](./2026-12-04-plan-kube-terminal-activation.md)）在激活时向
`~/.zshrc` 追加 `export KUBECONFIG=...`。但 DSH agent 的 bash 工具执行的是 `bash -c`，既不是
交互 shell 也不是 login shell，不读任何 rc 文件；它继承的是 DSH 宿主进程的 `process.env`。
因此旧方案对 agent 完全无效。`ctx.shellEnv` 只接受 `DSH_*` 前缀，也不能注入 `KUBECONFIG`。

## 2. 目标与非目标

目标：
- 激活/停用后，DSH agent 的下一次 bash 调用、新开的 DSH 终端、新启动的 MCP 进程立即拿到正确
  `KUBECONFIG`，不需要重启 DSH。
- DSH 之外新启动的 zsh/fish（含非交互 `zsh -c`）与已打开的交互终端也能拿到，前提是用户显式
  安装了一次性终端钩子。
- 激活/停用不再写任何 rc 文件；只有安装/更新/卸载钩子或迁移旧块才写。
- 旧版 `shell-profile` 激活记录可读、可停用、可一键迁移。

非目标：不新增 Agent 写工具；不改 DSH 源码；不自动设置 `BASH_ENV`；不覆盖用户手动设置的
`KUBECONFIG`。

## 3. 用户场景

- 用户在面板激活集群 A → 同一个会话的下一次 agent bash 里 `echo $KUBECONFIG` 等于 A 的合并值。
- 用户停用 → 下一次 agent bash 看到 DSH 启动时的原值（或未设置）。
- 用户点「安装终端钩子」→ 新开 `zsh -c` 与交互 zsh 都读到当前值；已打开的 zsh 下一个提示符更新。
- 旧用户升级 → 面板提示旧 export 块，点「迁移旧激活块」后旧块被钩子块取代。
- 用户关闭 `exportToHost` → 宿主环境还原，状态文件与钩子照常工作。

## 4. 验收标准

- AE-1：GUI 激活后同一会话的下一次 agent bash `KUBECONFIG` 等于激活集群的合并值；无需重启。
- AE-2：停用后下一次 agent bash 看到 DSH 启动时的原值或未设置。
- AE-3：重启 DSH 后宿主环境按激活记录自动恢复。
- AE-4：装好钩子后 `zsh -c` 与新开交互 zsh 都能看到当前值；已打开的 zsh 下一个提示符更新。
- AE-5：激活/停用不修改任何 rc 文件（sha 不变）。
- AE-6：旧 export 块可停用、可一键迁移；迁移后旧块移除。
- AE-7：关闭 `exportToHost` 后宿主环境还原；状态文件与钩子照常工作。
- AE-8：服务面与 `kube_list_contexts` 输出仍不含路径与 export 值。
- 门禁：`pnpm lint`、`pnpm -r test`、`pnpm build` 全绿。

## 5. 未排期

- 持久 bash 会话、已打开的 DSH 终端、已启动的 MCP 进程刷新（DSH 不重读宿主环境）。
- Windows/PowerShell 的钩子。
- 多个钩子目标（例如同时 zsh 与 bash）。
