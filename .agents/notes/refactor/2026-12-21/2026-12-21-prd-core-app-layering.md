# core 核心层 + 独立应用层（DSH 插件 / CLI）· 2026-12-21

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #8，分支 `refactor/core-app-layering`；用户手工验收通过） |
| 日期 | 2026-12-31 |
| 需求 | 见本文件；设计见 [plan](./2026-12-21-plan-core-app-layering.md) |
| 范围 | SSH / K8s 领域逻辑抽成与 DSH 无关的 core 包；现有插件改为 core 之上的 DSH 应用；新增 npm 命令行应用 `remote-host`；分层目录与机检守卫 |
| 不做 | 不改插件对外契约（包名、插件 id、路由、工具、服务面、数据文件）；CLI 不做主机 / 受管密钥 / 集群的增删改；CLI 不与插件共享数据；不做 MCP 等其它应用 |

## 背景

SSH 与 K8s 的引擎、存储与 kubeconfig 读写都长在 DSH 插件包里，并通过生成副本 `dsh-home.ts`
硬绑 `$DSH_HOME`。想在 DSH 之外复用（命令行、将来的 MCP server）只能复制代码。

## 目标与非目标

- 领域逻辑只有一份，在 core；core 不依赖 DSH、不认识应用，数据位置由应用给。
- DSH 插件行为与契约不变，已安装用户升级无感，读同一份 `$DSH_HOME/dsh-*.json`。
- 新增可 `npm i -g` 的 CLI，数据目录独立（用户选择），只做执行与只读类命令加 `ssh import`。
- 新应用只需新建一个应用包依赖 core。
- 非目标：CLI 的配置管理命令；插件与 CLI 共享数据；新能力。

## 用户场景

- 运维在没有 DSH 的机器上 `remote-host ssh exec web uptime`，退出码可用于脚本。
- 从 `~/.ssh/config` 导入主机后批量执行 `ssh cluster --env staging …`。
- `eval "$(remote-host kube activate prod)"` 后 `remote-host kube use staging`，切换带备份与回滚。
- 开发者给新能力加 core 时，`pnpm lint` 拦住 core 引入 DSH 或能力间互相依赖。

## 验收标准

- AE-1 `pnpm lint` / `pnpm test` / `pnpm build` 全绿（真实 sshd 用例以宿主完整权限运行）。
- AE-2 `check:layers` 拦住故意加入的违规依赖与越界相对 import（单测覆盖）。
- AE-3 dsh-ssh / dsh-kube 的 `lib/client.js` 不含 ssh2 或 core 运行时代码，`lib/index.js` 以包名 import core。
- AE-4 插件在一次性 DSH_HOME 的 dev 实例中行为与重构前一致，读写的仍是该 HOME 下的 `dsh-ssh.json` / `dsh-kube.json`。
- AE-5 打包后的 CLI 在临时前缀安装可用：`ssh import`、`ssh list` 工作，不创建 `~/.dsh`。
- AE-6 `pnpm version:check` 覆盖所有分层后的包。

## 未排期

- CLI 的主机 / 集群增删改与受管密钥命令。
- MCP server 等其它应用。
- 插件与 CLI 显式共享数据目录的选项。
