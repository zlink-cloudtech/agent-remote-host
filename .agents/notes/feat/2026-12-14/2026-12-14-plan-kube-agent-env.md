# Kubernetes 激活对 agent 非交互 shell 生效（plan）

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #6，分支 `feat/kube-agent-env`） |
| 日期 | 2026-12-14 |
| 需求 | [PRD](./2026-12-14-prd-kube-agent-env.md) |
| 范围 | host-env / state-file 投影、终端钩子、legacy 兼容、面板与路由 |
| 不做 | 同 PRD |

## 1. 决策

| # | 决策 | 依据 / 被否方案 |
| --- | --- | --- |
| D-1 | 激活记录仍是唯一事实源；投影 = 宿主 `process.env`、状态文件、可选钩子 | 被否：继续写 export 块（agent 拿不到）；`launchctl setenv`（仅 macOS）；symlink 槽位（依赖 kubectl 边缘行为） |
| D-2 | 新增 volatile 配置 `exportToHost`（默认 `true`），开启时设置宿主 `process.env.KUBECONFIG` | 用户要有开关 |
| D-3 | 状态文件 `$DSH_HOME/dsh-kube.active`：0600、tmp + rename、一行 `files.join(delimiter)`；停用删除 | 钩子只 read，不 source/eval |
| D-4 | 钩子单独安装，与激活解耦；只在显式点击时写一次 rc | 去掉每次激活的快照/备份/漂移复杂度 |
| D-5 | 钩子目标：zsh `${ZDOTDIR:-~}/.zshenv`（可新建 0644）、bash `~/.bashrc`、fish `config.fish`；`shellProfilePath` 改为钩子目标覆盖 | `.zshenv` 对非交互 zsh 也加载；bash 非交互只读 `$BASH_ENV`，只写文档 |
| D-6 | 新记录 `effector: 'manual'`；旧 `shell-profile` 记录照常读取并标 legacy；store version 仍 1 | 旧版本读到新记录按 manual 处理，降级安全 |
| D-7 | 有效激活 = 有记录、集群存在、解析文件与记录一致；钩子/旧块不影响 apply 门禁 | agent 层不依赖 rc |
| D-8 | 宿主环境还原：首次 apply 记下原值；停用/关闭开关/dispose 时仅在当前值仍等于插件上次写入值时还原，否则告警不覆盖 | 不破坏别人的改动 |
| D-9 | 接受暴露面变化：agent shell 能看到 kubeconfig 路径并直接跑 kubectl；仍不新增写工具，服务面/工具输出无路径 | 需求本身；写操作仍受 DSH 沙箱与审批约束 |

## 2. 架构与数据流

```
store.activation (事实源)
   ├─ writeState()   → $DSH_HOME/dsh-kube.active  → 钩子 read → KUBECONFIG
   ├─ HostEnv.apply() → process.env.KUBECONFIG → 子进程继承（bash 工具 / 新终端 / MCP）
   └─ hook block（一次性）→ .zshenv / .bashrc / config.fish 读取状态文件
```

- `host-env.ts`：`HostEnv.apply(value)` / `restore()` / `applied`。
- `state-file.ts`：`readState` / `writeState` / `clearState`。
- `profile.ts`：`HOOK_START/END`、`renderHook`、`scanHooks`、`spliceHook`、`removeHook`、
  `resolveHookTarget`、`writeProfileAtomic(createIfMissing)`。
- `activation.ts`：`activate` 写状态 → store → hostEnv；`deactivate` 清记录/状态/宿主环境（旧
  shell-profile 记录仍按快照移除旧块）；`installHook(snapshot?, legacy?)` / `uninstallHook`；
  `syncProjection()` 启动与 volatile 更新时自愈；`dispose()` 还原。
- `index.ts`：Config 新增 `exportToHost`；`sync()` 调 `syncProjection`；禁用/卸载调 restore。
- `routes.ts`：新增 `POST /api/dsh-kube/hook/install`、`POST /api/dsh-kube/hook/uninstall`；
  `/activate` 忽略旧 `effector`/`profile`。
- `protocol.ts`：`KubeActivationStatus` 增加 `hostEnv`、`hook`、`legacy`，移除
  `supported/profile/exportLine/existingKubeconfigLine`；drift 只剩 `files-changed`/`cluster-missing`。
- client：`ActivationDialog` 去掉 effector 选择；`KubePanel` 增加钩子状态行与
  `HookDialog`（安装/卸载/迁移确认）；`api.ts` 新增 installHook/uninstallHook。

## 3. 钩子块（zsh）

```zsh
# >>> dsh-kube hook (v1) >>>
__dsh_kube_sync() {
  local __v=
  [[ -r '<STATE>' ]] && IFS= read -r __v < '<STATE>'
  [[ "$__v" == "${__DSH_KUBE_SYNCED-}" ]] && return 0
  if [[ -n "$__v" ]]; then export KUBECONFIG="$__v"
  elif [[ -n "${__DSH_KUBE_SYNCED-}" && "${KUBECONFIG-}" == "$__DSH_KUBE_SYNCED" ]]; then unset KUBECONFIG
  fi
  export __DSH_KUBE_SYNCED="$__v"
}
__dsh_kube_sync
[[ -o interactive ]] && autoload -Uz add-zsh-hook && add-zsh-hook precmd __dsh_kube_sync
# <<< dsh-kube hook (v1) <<<
```

bash 用 `PROMPT_COMMAND` 前置；fish 用 `--on-event fish_prompt`。`__DSH_KUBE_SYNCED` 导出后子 shell
不覆盖父 shell 的手动值，且不以 `DSH_` 开头不会被 DSH 过滤。

## 4. 风险与回滚

- 状态文件写失败 → 激活失败、store 不改、宿主环境不变。
- store 写失败 → 状态文件回滚，`E_ACTIVATION_FAILED`。
- 外部改了宿主 `KUBECONFIG` → 只告警不覆盖。
- 目录新增文件 → `files-changed`，重新激活修复。
- 钩子为 outdated/ambiguous → 面板提示重新安装或手工修复。
- 回滚：停用 → 卸载钩子 → 恢复旧版本；旧版会忽略新记录中的字段。
- 测试一律临时 HOME/DSH_HOME/注入 env 对象，不碰真实 rc 与 process.env。

## 5. 验收对照

AE-1…AE-8 见 PRD；单测覆盖 host-env、state-file、profile 钩子块、真实 zsh/bash 钩子执行、
activation 的 legacy/迁移/漂移、routes 的 hook 准入与 stale、面板钩子状态与对话框；
`pnpm lint` / `pnpm -r test` / `pnpm build` 全绿；dev 实例用临时 DSH_HOME 自验 AE-1…AE-4。
