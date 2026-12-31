# core 核心层 + 独立应用层 · 实施记录 · 2026-12-21

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #8，分支 `refactor/core-app-layering`；用户手工验收通过） |
| 日期 | 2026-12-31 |
| 需求 | [PRD](./2026-12-21-prd-core-app-layering.md) |
| 范围 | 见 PRD |
| 不做 | 见 PRD |

## 决策记录

- D-1 core 按能力拆：`remote-core`（领域无关）、`ssh-core`、`kube-core`，能力 core 互不依赖。
  被否：单一 core 包——kube 使用方会被迫装 ssh2，也打破「能力间零依赖」。
- D-2 目录分层 `packages/{core,dsh,cli}/*`。被否：平铺——分层只靠命名，无法按目录机检。
- D-3 CLI 只做执行与只读类命令加 `ssh import`；主机与集群靠手改 JSON（用户选择）。
- D-4 CLI 数据独立：`--home` > `$REMOTE_HOST_HOME` > `~/.remote-host`，绝不回退 `DSH_HOME`；文件
  名中性（`ssh.json`、`kube.json`…），格式与插件相同，用户可手动复制（用户选择）。
- D-5 CLI 包名 `@zlink-cloudtech/remote-host`，命令 `remote-host`（用户指定）。
- D-6 core 不读 `DSH_HOME`：`HostStore(path)`、`ClusterStore(path)` 路径必填；`KubeEngine` 新增必填
  `dataDir` 与可选 `fileNames`（`kubeDataPaths` 统一解析）。插件传 `$DSH_HOME` 与历史文件名，
  已安装的 shell 钩子继续读 `dsh-kube.active`。
- D-7 `exportToHost` 在 core 默认 false（改写 `process.env` 是进程全局副作用），插件显式传配置值
  （默认仍为 true）。被否：core 保持默认 true——CLI 等应用会意外改自身环境。
- D-8 core 以 npm 包发布、插件以 `workspace:^` 依赖，不打进插件 lib。被否：bundle 进插件——
  CLI 与插件各带一份副本，修 bug 要发两遍。
- D-9 core 导出带 `source` 条件：工作区内 tsconfig（`customConditions`）与 vitest 直接用源码，
  `tsconfig.build.json` 清空条件、`pnpm -r build` 按拓扑先建 core。被否：工作区也走 `lib/`——
  每次改 core 都要先 build 才能测插件。
- D-10 `protocol.ts` 拆分：领域类型进 core 的 `./protocol`（纯类型），插件的 `protocol.ts` 只留
  路由常量与终端帧并 `export type` 转出，client 代码 import 路径不变、bundle 不含 core 代码。
- D-11 Web 终端会话表（`terminal-sessions.ts`，依赖 `ws`）留在插件：它服务 DSH 的 WebSocket 传输，
  CLI 不需要。
- D-12 CLI 自写小参数解析器而不用 `node:util` `parseArgs` 或第三方库：需要「第 N 个位置参数之后
  原样透传」（`ssh exec web ls -la`），`parseArgs` 做不到。
- D-13 新增 `scripts/check-layers.mjs` 并入 lint：检查 manifest 依赖与 `src/`、`tests/` 的 import；
  测试复用 core 的 `tests/helpers/` 夹具是唯一允许的越包相对引用。

## 架构与数据流

```text
packages/core/remote-core   writePrivateFileAtomic, expandHome
packages/core/ssh-core      HostStore(path) + SshEngine  ──┐
packages/core/kube-core     ClusterStore(path) + KubeEngine({ dataDir, fileNames, exportToHost })
                                                           │
packages/dsh/dsh-ssh   store-path.ts → $DSH_HOME/dsh-ssh.json; routes / tools / dshSsh / terminal sessions
packages/dsh/dsh-kube  data-paths.ts → $DSH_HOME + dsh-kube.*; routes / tools / dshKube; exportToHost from config
packages/cli/remote-host  context.ts → ~/.remote-host; ssh / kube commands; exportToHost false
```

## 实施步骤（每步单独提交，lint / test / build 保持绿）

1. `chore`：插件迁入 `packages/dsh/`，workspace、version / check-bundle / sync-shared 脚本与 release
   workflow 改按层发现。
2. `refactor`：新增 remote-core，两个插件的 store 与状态文件改用它。
3. `refactor`：抽 ssh-core（引擎、store、ssh_config 解析及测试），dsh-ssh 依赖它。
4. `refactor`：抽 kube-core（引擎、store、kubeconfig、writer、backups、activation、profile、
   state-file、host-env 及测试），dsh-kube 依赖它。
5. `build`：check-layers 守卫。
6. `feat`：remote-host CLI 及测试。
7. `docs`：根与各包 AGENTS / 双语 README、本笔记。

## 风险与回滚

- 新 npm 包名（三个 core 与 CLI）首次发布需要 `NPM_TOKEN` 对 scope 有权限；release 按拓扑
  `pnpm -r --sort publish`，core 先发。
- DSH 通过 npm 安装插件时要能解析 core 依赖；发布后需用 `dsh plugin add` 从 npm 再验一次。
- 数据格式与路径不变，无迁移；任何一步可单独 revert。
- 宿主 shell 已激活 dsh-kube（导出 `KUBECONFIG`）时 `hook-shell` 用例会读到该值，属于测试环境
  问题，用 `env -u KUBECONFIG` 运行。

## 验收对照

- AE-1：`pnpm lint`、`pnpm build`、`env -u KUBECONFIG pnpm -r test`（真实 sshd 用例以宿主完整权限）与
  `pnpm test:scripts` 全绿；重构前后插件测试总数一致，另有 core 与 CLI 新测试。
- AE-2：`scripts/check-layers.test.mjs` 覆盖 core 依赖 DSH SDK、能力 core 互依、core 依赖应用、
  CLI 依赖 DSH、插件互依、越界相对 import 等违规。
- AE-3：构建后 `lib/client.js` 中无 ssh2 / core 符号，`lib/index.js` 只以包名 import core。
- AE-4：一次性 DSH_HOME dev 实例自验，结论见下节。
- AE-5：`pnpm pack` 四个包后在临时前缀 `npm install`，`remote-host --version`、`ssh import`、
  `ssh list` 正常，数据落在 `~/.remote-host`，未创建 `~/.dsh`。
- AE-6：`version check passed: 10 files`。

## dev 实例自验

一次性 `DSH_HOME=<repo>/.dsh-dev-core-app-layering`，`dsh web --no-open --port 3197`（DSH
0.3.0-rc.3），`link:` 挂 `packages/dsh/dsh-remote`，启动前 `env -u KUBECONFIG`：

- 宿主半区：`POST /api/dsh-ssh/hosts` 写入 `$DSH_HOME/dsh-ssh.json`（0600）；`POST /api/dsh-kube/clusters`
  写入 `$DSH_HOME/dsh-kube.json`（0600）；`activate` 写 `$DSH_HOME/dsh-kube.active`（历史文件名不变）；
  `contexts` 返回合并视图；`use-context` 把 `current-context` 从 a 切到 b，并在 `kube-backups/<id>/`
  留下一份备份；对不可达主机 `exec` 返回连接错误。
- 客户端半区：boot 载荷登记三个 client 入口，三份 `client.js` 均 200，且不含 ssh2 / core 符号；
  headless Chrome 截图显示侧边栏只有一个「远程」入口（壳合并了 SSH 与 K8s），日志无报错。
- 卸载：`dsh plugin remove` 后重启，`/api/dsh-ssh/*`、`/api/dsh-kube/*` 不再注册，boot 载荷不再含
  插件入口；重新安装后数据仍在。
- 未覆盖：真实 SSH 主机的 Web 终端与 SFTP 交互（由 core 与插件的单测、真实 sshd 用例覆盖），
  面板内逐项点击。
