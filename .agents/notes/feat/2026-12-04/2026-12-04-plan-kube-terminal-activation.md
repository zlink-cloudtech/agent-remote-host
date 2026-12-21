# Kubernetes 终端激活设计与实施（plan）

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #3，分支 feat/kube-terminal-activation；验收通过） |
| 日期 | 2026-12-04 |
| 需求 | [PRD](./2026-12-04-prd-kube-terminal-activation.md) |
| 范围 | activation 数据模型、profile 受管理块、路由门禁、服务/工具投影、面板交互 |
| 不做 | 内置终端、多 profile、PowerShell 自动写、自动卸载清理 |

## 1. 决策

| # | 决策 | 依据 |
| --- | --- | --- |
| D1 | store 顶层 activation 单值 | 同一时刻只有一个终端 KUBECONFIG |
| D2 | shell-profile 与 manual 两种 effector | Windows/自管 KUBECONFIG/未来内置终端的逃生口 |
| D3 | store 是激活事实源，profile 块是投影，读时校验 | 未来终端只消费 store；块被手改可报告漂移 |
| D4 | profile 路径只来自配置/自动识别，不接受请求指定 | 限制写目标；路径属于本机元数据 |
| D5 | 只有有效激活显示 current 并允许 apply/restore | 消除两个 current 的歧义 |
| D6 | 块追加 EOF、单个块、快照 + 备份 + 原子写 | 覆盖已有 KUBECONFIG 且可逆 |
| D7 | 激活集群删除/改路径拒绝，重命名允许 | 避免块与登记项脱节 |
| D8 | 加载/停用/卸载不自动写 profile | DSH 重启不应清掉终端设置；文档说明卸载残留 |
| D9 | 复用 mergeKubeconfigPaths | 与现有读取一致 |
| D10 | 服务契约升到 2，新增 active，current 仅激活集群 | 服务/工具不泄露 profile，语义单一 |
| D11 | 侧栏状态点改为激活状态；文件健康度移到详情文件列表的状态列 | 用户反馈：绿点容易被误读为“已激活”；文件状态应在文件列表里看 |

## 2. 数据模型

store:

    {
      "version": 1,
      "activation": {
        "clusterId": "k-1a2b3c4d",
        "effector": "shell-profile",
        "files": ["/abs/a", "/abs/b"],
        "profilePath": "/Users/u/.zshrc",
        "shell": "zsh",
        "activatedAt": 1796374142987
      },
      "clusters": []
    }

- manual 时 profilePath/shell 省略；files 仍记录。
- delete/update(paths)/replace 对激活集群的冲突返回 E_CLUSTER_ACTIVE；相同 paths 放行。
- 版本仍为 1，旧版本保留未知顶层字段。

受管理块:

    # >>> dsh-kube active cluster (v1) >>>
    # cluster: k-1a2b3c4d
    export KUBECONFIG='/abs/a:/abs/b'
    # <<< dsh-kube active cluster (v1) <<<

- zsh/bash/posix 用 export；fish 用 set -gx；PowerShell 仅 manual 预览。
- 追加 EOF；跟随文件行尾；符号链接编辑 realpath 目标；UTF-8 ≤ 1 MiB；备份保留 3 份。

## 3. 路由与投影

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | /api/dsh-kube/activation?cluster= | 状态 + 指定集群的待导出文件/命令预览 |
| POST | /api/dsh-kube/activate | id + effector + profile 快照 |
| POST | /api/dsh-kube/deactivate | profile 快照 |

- 错误：E_CLUSTER_NOT_ACTIVE/E_CLUSTER_ACTIVE/E_ACTIVATION_DRIFT/E_ACTIVE_PROFILE_CHANGED/
  E_PROFILE_*；E_STALE_FILE 复用 409。
- 服务 dshKube v2：DshKubeCluster 增加 active；currentContext 只在激活集群出现；无 profile/export。
- 工具 kube_list_contexts：每行 active；未激活不输出 current；描述明确激活只能 GUI。
- KubeClusterSummary/KubeContextsResult 增加 active；current 仍是合并视图原值，面板按 active 隐藏。

## 4. 事务

shell-profile 激活：解析文件（至少一个）→ 解析 profile → 已有 shell-profile 必须同 profile →
快照校验 → 单块校验 → 渲染/替换/追加 → 备份 → 原子写 → store.setActivation；store 失败用备份
回写并报 E_ACTIVATION_FAILED。

manual 激活：解析文件 → 有 shell-profile 记录或 profile 有孤儿块则拒绝 → 只写 store。

停用：manual 清记录；shell-profile 按记录 profile 读文件 → 快照/单块校验 → 移除块 → 备份/原子写
→ 清记录；记录不存在时清理配置 profile 的孤儿块；profile 不存在则清记录；异常保留记录。

apply/restore：先 activation.assertEffective：未激活 E_CLUSTER_NOT_ACTIVE；记录在但块/文件/
profile 不一致 E_ACTIVATION_DRIFT；manual 视为有效。

## 5. 边界

- 多块/残缺 marker 拒绝；不自动修。
- 手改/删块、目录新增文件、profile 设置改变 → 漂移；apply 拒绝，重新激活可修复。
- 已打开终端不受激活/停用影响；之后切 context 立即影响。
- 多个 DSH home 共用 profile 时后写者覆盖，旧实例显示漂移。
- 卸载不清理块；文档要求先停用。
- profile 备份按凭据处理；测试只用临时 profile。

## 6. 风险与回滚

- 编辑 shell 启动文件是高风险操作：受管理块 + 确认 + 备份 + 快照 + 原子写 + 不自动写。
- 升级后默认未激活，apply/restore 需先激活；面板顶部条引导。
- 旧版本忽略 activation 字段但保留；降级前先停用。
- 回滚：停用 → 恢复备份/手删块 → 回退代码。

## 7. 验收

对应 PRD AE-1…AE-10；单测覆盖 profile/store/activation/routes/service/tools/panel；门禁：
test / typecheck / build / sync-shared:check / version:check / check:bundle；dev 实例用临时
profile 手工验收。


## 8. 取代

本方案的终端生效方式已被 [2026-12-14 plan](./2026-12-14-plan-kube-agent-env.md) 取代：

- D6（每次激活改写 profile 的受管理 export 块）→ 新方案 D-4：激活只写状态文件与宿主环境，
  rc 只在用户安装一次性终端钩子时写。
- D8（加载/停用/卸载不自动写 profile）→ 新方案保留「不自动改 rc」；激活/停用本身不再写 rc。
- D2 的 `shell-profile` effector → 新记录一律 `manual`；旧 `shell-profile` 记录只读兼容，可用
  `installHook(..., legacy?)` 迁移。旧 export 块仍由 `status.legacy` 报告，`deactivate` 按旧快照移除。
