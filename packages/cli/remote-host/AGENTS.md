# AGENTS.md — remote-host (CLI)

命令行应用 `remote-host`：在 ssh-core 与 kube-core 之上提供 `ssh` 与 `kube` 两组命令。

## 边界

- 只依赖 core 包；不依赖 `@deepseek-ai/*` 与任何 DSH 插件包（`pnpm check:layers` 机检）。
- 数据目录：`--home` > `$REMOTE_HOST_HOME` > `~/.remote-host`；**绝不回退到 `DSH_HOME`**，
  不读写插件的 `dsh-*.json`。文件：`ssh.json`、`kube.json`、`kube.active`、`kube-backups/`。
- 范围只含执行与只读类命令加 `ssh import`：不做主机 / 受管密钥 / 集群的增删改，用户手改 JSON
  （格式见 README）。新增写类命令需要先写 PRD。
- `kube` 永远 `exportToHost: false`，不安装 shell 钩子、不写 rc 文件；`activate` 只写
  `kube.active` 并打印 `export KUBECONFIG=…` 供用户 `eval`。
- kubectl 路径来自 `$REMOTE_HOST_KUBECTL`，默认 PATH 上的 `kubectl`。

## 输出与退出码

- 文本输出给人看，`--json` 给机器；JSON 里同样不含凭据，`ssh list` 把 `proxyCommand` 原文
  投影成 `proxyCommandConfigured`。
- 退出码：0 成功；1 操作失败（core 错误码以 `[E_…]` 附在 stderr）；2 用法错误；
  `ssh exec` 透传远端退出码，超时 124，连接 / 认证失败 255（与 ssh(1) 一致）。
- `ssh exec <alias>` 与 `ssh cluster` 之后的所有 token 原样拼成远端命令，选项只在命令前解析；
  `-h` / `--help` 只在命令位置生效，不吞掉远端参数。
- `ssh tunnel` 前台常驻，SIGINT / SIGTERM 时停隧道并退出；`bin.ts` 结束时 `process.exit`，
  避免残留句柄让进程挂住。

## 测试

- 在进程内调 `main()`（`tests/helpers/run.ts`），用 core 的内嵌 ssh2 Server 与假 kubectl；
  每个用例用临时数据目录，不碰真实 home。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/remote-host test
pnpm --filter @zlink-cloudtech/remote-host typecheck
pnpm --filter @zlink-cloudtech/remote-host build
pnpm check:layers
```
