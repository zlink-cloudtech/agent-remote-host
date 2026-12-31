# AGENTS.md — kube-core

kubeconfig context 管理引擎：集群登记、合并视图读取、保真切换（备份 / 校验 / 回滚 / 撤销）、
单集群激活（状态文件、可选进程环境投影、一次性 shell 钩子）。只走 `kubectl config`，不连集群。
DSH 插件 `dsh-kube` 与 CLI `remote-host` 都建在它之上。

## 边界

- 不依赖 `@deepseek-ai/*`、不依赖 ssh-core 或任何应用；只依赖 `remote-core`。
- 所有落盘位置由应用给：`ClusterStore(path)` 必填；`KubeEngine` 的 `dataDir` 必填，
  `fileNames` 可覆盖默认名（`kube.json` / `kube.active` / `kube-backups` / `kube-profile-backups`），
  `kubeDataPaths(dataDir, names)` 统一解析。DSH 插件沿用历史名 `dsh-kube.*`，不要改它的默认。
- `exportToHost` 默认 **false**：改写 `process.env` 是进程全局副作用，只有应用显式打开
  （DSH 插件按配置打开，CLI 永不打开）。
- 钩子块 marker 仍是 `# >>> dsh-kube hook (v1) >>>`，已安装在用户 rc 文件里，不得改名。

## 不变量（应用继承这些规则）

- 写操作只改顶层 `current-context` 一行，顺序固定：幂等 → 快照校验 → 目标存在 → 0600 备份 →
  保真替换 → 临时文件双校验 → 原子 rename → 回读，不一致用备份回写并报 `E_APPLY_FAILED`。
  不用 `kubectl config use-context` 写文件。写入落点是合并列表第一个存在的文件。
- 只有有效激活的集群允许 apply / restore（`E_CLUSTER_NOT_ACTIVE` / `E_ACTIVATION_DRIFT`）。
- 激活与停用绝不写 shell profile；钩子只在显式 `installHook` / `uninstallHook` 时写。
- kubeconfig 路径、状态文件、export 值是应用本地元数据；token、证书、kubeconfig 原文永不外露，
  错误信息可带 kubectl stderr 但不带文件内容。命令一律 argv + `spawn`。

## 测试

- 一律临时目录 + `tests/helpers/fake-kubectl.ts`（跨包夹具，插件与 CLI 测试相对引用），
  不读写真实 `~/.zshenv` / `~/.zshrc`，不依赖真实集群。
- 宿主 shell 里若已激活 dsh-kube（导出了 `KUBECONFIG`），`hook-shell` 用例会读到该值；
  用 `env -u KUBECONFIG pnpm … test` 运行。

## 提交前检查

```sh
env -u KUBECONFIG pnpm --filter @zlink-cloudtech/kube-core test
pnpm --filter @zlink-cloudtech/kube-core typecheck
pnpm --filter @zlink-cloudtech/dsh-kube test
pnpm --filter @zlink-cloudtech/remote-host test
pnpm check:layers
```
