# @zlink-cloudtech/kube-core

[English](README.md) | 中文

[`dsh-kube`](../../dsh/dsh-kube) 插件与 [`remote-host`](../../cli/remote-host) CLI 背后的 kubeconfig context
引擎。它把集群登记为 kubeconfig 路径，只通过 `kubectl config` 读取合并后的 `KUBECONFIG` 视图，以备份、
校验、回读与撤销的方式切换 `current-context`，并维护唯一的激活集群。从不访问集群 API，也不依赖 DSH。

```ts
import { ClusterStore, KubeEngine, kubeDataPaths } from '@zlink-cloudtech/kube-core'

const dataDir = '/path/chosen/by/the/app'
const store = new ClusterStore(kubeDataPaths(dataDir).store)
const engine = new KubeEngine(store, { dataDir })
try {
  const id = store.findByName('prod')!.id
  await engine.activate(id)
  await engine.apply(id, 'staging')
} finally {
  engine.dispose()
}
```

| 导出 | 作用 |
| --- | --- |
| `kubeDataPaths(dataDir, fileNames?)` | 在一个数据目录下解析存储、状态文件与备份目录（默认 `kube.json`、`kube.active`、`kube-backups`、`kube-profile-backups`） |
| `ClusterStore(path)` | 集群登记：id、名称、1–8 个 kubeconfig 路径、说明与激活记录。仅属主可读，原子写入 |
| `KubeEngine(store, { dataDir, … })` | `read`、`apply`、`restore`、`backupsOf`、`activate`、`deactivate`、`activationStatus`、`installHook`、`uninstallHook`、`syncProjection`、`dispose`。选项：`kubectlPath`、`commandTimeoutMs`、`backupKeep`、`fileNames`、`exportToHost`（默认 `false`）、`shellProfilePath` |
| `KubeError` | 错误带稳定的 `code`，如 `E_STALE_FILE`、`E_CLUSTER_NOT_ACTIVE` |
| `@zlink-cloudtech/kube-core/protocol` | 供浏览器 bundle 使用的纯类型结构 |

## 保证

- 切换只改合并列表中第一个存在的文件的顶层 `current-context` 一行：幂等检查、快照校验、目标校验、
  0600 备份、文本替换、用 kubectl 校验暂存文件、原子 rename，回读不一致时用备份恢复。
- 只有有效激活的集群才能切换。激活写状态文件；只有 `exportToHost: true` 时才改 `process.env`，
  从不写 shell 启动文件（钩子是单独的显式调用）。
- 不保存也不返回 kubeconfig 内容、token 与证书；错误可带 kubectl stderr，但不带文件内容。

## 许可证

MIT
