# Kubernetes 终端激活与单一 current 语义（PRD）

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #3，分支 feat/kube-terminal-activation；验收通过） |
| 日期 | 2026-12-04 |
| 需求 | 见本文件 |
| 范围 | 一次只能激活一个集群；激活写入终端 profile（或手动标记）；只有激活集群可切 context；漂移检测与写入门禁 |
| 不做 | 内置终端、资源浏览、自动写 PowerShell、多个 profile 同时激活、自动卸载清理、Agent 写工具 |

## 1. 背景

用户在一台机器上登记了两个 kubeconfig 组：Midea（两个 configs 文件）与本地（默认 config）。
两组各自显示一个 current，因为 current-context 是 kubeconfig 的文件级字段；但用户终端只有一个
KUBECONFIG，实际生效的只有一个。插件没有“全局 current”概念，于是出现两个 current 徽标。

根因不是读写 bug：每个登记项只读自己的合并视图，current-context 允许每个文件各自保存。问题在于
面板把“本组 current”展示成“终端 current”，且没有约束“哪个合并视图进入终端”。

DSH 没有内置终端，因此必须给系统终端一个副作用才能让激活真正生效：把该集群的 KUBECONFIG 写进
shell 启动文件。未来有内置终端时，这一步可以变成可选项，激活状态本身独立存放。

## 2. 目标与非目标

目标：
- 同一时刻只有一个激活集群；只有它显示 current、允许 apply/restore。
- 激活有两种 effector：shell-profile（写受管理块）与 manual（只记录，用户自行设置 KUBECONFIG）。
- 激活可撤销；块外内容不变；写前备份、快照校验、多块拒绝。
- 漂移可检测（块缺失/被改/文件列表变化/profile 改变/集群消失/孤儿块/多块）。
- 服务面与 Agent 工具不出现 profile 路径或 export 值；Agent 不能激活或切换。

非目标：内置终端、多 profile、自动写 PowerShell、自动导入 KUBECONFIG、清空其它文件的
current-context、资源浏览、自动卸载清理。

## 3. 用户场景

1. 用户登记多个互斥的 KUBECONFIG 环境（个人 orbstack、公司 Midea、客户目录）。每个环境在不同
   终端/项目里使用；用户激活当前要用的那个，再切它的 context。
2. 用户只有一份 KUBECONFIG，把全部文件登记成一个集群；激活一次后一直使用，不必反复设置。
3. 用户自行管理 KUBECONFIG（direnv/IDE/Windows），使用 manual 激活，只让面板记录“当前用哪组”，
   不写任何文件。

## 4. 交互

- 侧栏：状态点表示激活状态（绿 = 有效激活，红 = 激活异常，灰 = 未激活）；激活集群显示 current，
  未激活显示“未激活”，激活异常显示“激活异常”。
- 详情：kubeconfig 文件列表 + 状态列（正常/缺失/不可读/目录为空/生效文件）；文件健康度不再用
  侧栏状态点表达。
- 顶部激活条：显示集群 → profile，或未激活/漂移原因；激活时提供停用。
- 详情：未激活时隐藏 current，apply/restore 禁用并提示先激活；激活按钮打开确认对话框。
- 对话框：展示将导出的文件、profile、shell、已有 KUBECONFIG 行号、覆盖/备份/新终端提示；
  两个动作：写入 profile 或手动标记。
- 停用：确认后只移除受管理块；manual 只清记录。
- 资源与备案：profile 备份 0600、目录 0700。

## 5. 术语

| 术语 | 定义 |
| --- | --- |
| 激活集群 | store 顶层 activation 记录的 clusterId；同一时刻最多一个 |
| shell-profile | 向 profile 追加一个受管理 export 块；块外字节不变 |
| manual | 只记录激活，不写文件；用户自行设置终端环境 |
| 有效激活 | 记录存在、集群存在、块与文件列表一致（manual 视为有效） |
| 漂移 | 记录与 profile/文件列表不一致，禁止 apply/restore |

## 6. 验收标准

- AE-1 两个登记集群：只有激活集群显示 current；未激活 apply/restore 返回 409 并禁用。
- AE-2 激活写入唯一块；新终端或 source 后 current 正确；已打开终端在激活后切 context 立即变化。
- AE-3 停用只移除块，块外字节不变，原 KUBECONFIG 恢复；备份 0600。
- AE-4 切换激活替换块；不同 profile 必须先停用；manual 不写文件。
- AE-5 手改/删块、目录新增文件、profile 设置改变、孤儿块均被识别并阻止写入。
- AE-6 profile 在读取与写入之间被外部修改 → 409，不覆盖。
- AE-7 激活集群的删除/改路径被拒；重命名允许。
- AE-8 服务面/工具无路径/profile/export；profile 写入只由面板 POST 触发，加载/卸载不自动写。
- AE-9 CRLF、无尾换行、权限位、符号链接目标、UTF-8、1 MiB、引号注入均被处理或拒绝。
- AE-10 文档/双语 locale/提示词同步；全部门禁绿；dev 实例验收用临时 profile。

## 7. 未排期

内置终端、一次激活多个 profile、自动写 PowerShell、自动卸载清理、自动导入 KUBECONFIG、
按 KUBECONFIG 顺序自动匹配登记项。


## 6. 取代

终端生效方式已被 [2026-12-14 PRD](./2026-12-14-prd-kube-agent-env.md) 取代：激活不再写 shell
profile（旧方案的 `shell-profile` effector 仅作为 legacy 记录保留），改为投影到 DSH 宿主
`process.env`、`$DSH_HOME/dsh-kube.active` 与一次性终端钩子；验收标准 AE-1…AE-8 见新 PRD。
