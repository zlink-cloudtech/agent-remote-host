# 版本单一源（VERSION）与 version:check / version:release · 2026-12-04

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `chore/version-single-source`，未合并） |
| 日期 | 2026-12-04 |
| 需求 | 无独立 PRD：版本与发布流程（分发类），不引入新能力 |
| 范围 | 根 `VERSION` 作为唯一版本源；`scripts/version.mjs`（check / release）与其测试；根 `package.json` 两条脚本；根与三个子包版本对齐到 0.5.0；README / AGENTS 同步 |
| 不做 | 预发布后缀（`-beta.1`）、每包独立版本、自动 push、changelog 生成、npm 发布、CI workflow、改动 DSH 引擎版本声明（`dsh.engines` / `peerDependencies` / README 徽章） |

## 背景与现状

改动前仓库有四个彼此独立的版本：根 `0.1.0`、`dsh-ssh 0.5.0`、`dsh-kube 0.1.0`、
`dsh-remote-panel 0.1.0`；根 `README.md` 表格还硬编码了这三个包版本。同一个仓库的能力包
是一起分发、一起安装的，版本漂移既让人无法判断「装了哪一版」，也会让安装心跳上报互相
矛盾的版本：`shared/tsdown.client.ts`
在构建时从**本包** `package.json` 读取 version 注入 `__DSH_PKG_VERSION__`。

## 决策记录

| 编号 | 决策 | 依据与被否方案 |
| --- | --- | --- |
| D1 | 根 `VERSION` 是唯一版本源，根 `package.json` 与每个 `packages/*/package.json` 都必须等于它 | 一套能力一起发布，独立版本会让「仓库版本」失去意义。被否：保留每包独立版本（状态表与心跳都会漂移）；被否：直接用 `pnpm -r version`（只能改文件，无法先做一致性守卫，也拿不到统一 tag 语义） |
| D2 | 实现为 `scripts/version.mjs` 的 `check` / `release` 子命令，风格对齐 `scripts/sync-shared.mjs` | 与仓库既有脚本一致（ESM、`REPO_ROOT` 导出、退出码 0/1/2、英文输出）。`release` 直接复用 `checkVersions()` 函数而不是 spawn `pnpm run version:check`：同一份实现、可被单测直接调用 |
| D3 | 改写 manifest 用**外科式行替换**，匹配数必须恰好为 1 | committed manifest 是 2 空格缩进 + 数组换行；`JSON.parse` + `JSON.stringify` 会重排空白，让版本提交混入格式 diff。被否方案见其失败模式：出现 0 或 2 个 `"version"` 行（例如嵌套键）时直接报错，绝不猜 |
| D4 | `release` 默认「只提交版本文件 + 打 annotated tag」，绝不 push、绝不自动回滚 | 对齐 `pnpm version patch` 的语义；tag 必须指向包含版本改动的提交，所以只打 tag 不提交被否。逃生口：`--dry-run`、`--no-git`；部分失败时给出可复制的恢复命令 |
| D5 | git 前置条件：一致性、tracked 文件干净、HEAD 非 detached、`v<next>` 不存在；`main`/`master` 只告警 | 发布通常就在默认分支上执行，阻断会逼人加 flag；未跟踪文件放行，避免挡住 `.agents/notes` 或本地草稿 |
| D6 | 根 README 表格去掉硬编码版本，只留「已实现」 | 否则 README 就是第三个版本面，`version:check` 得再解析文档；被否：让 `release` 用正则同步 README（文档格式一变就漏改） |
| D7 | 基准版本取 `0.5.0`（现有最高值，`dsh-ssh` 不动，其余升到 0.5.0） | 避免 `dsh-ssh` 版本回退；改基准只需一次性修改 `VERSION` 与四个 manifest（check 立即通过，release 从此继续）。会话内的提问通道超时未获得答复，故按此默认值实施，并在 README 说明 |

## 架构与数据流

```
VERSION (唯一源) ──checkVersions()──> 根 package.json + packages/*/package.json
                                   │
release <major|minor|patch|x.y.z>  │
  1 parseTarget()                  │  参数非法 → 退出 2；非递增 x.y.z → 退出 1
  2 checkVersions()                │  不一致 → 列出漂移文件，退出 1，不修复
  3 computeNext()                  │  得到 next / tag `v<next>`
  4 assertGitReady()               │  非 worktree / detached / tag 已存在 / tracked 脏 → 退出 1
  5 rewriteManifestVersion() × N   │  先全部算好，再逐个写；只改版本值那一行
  6 checkVersions() 复核            │  复核失败 → 退出 1
  7 git add <版本文件> → commit → tag -a
  8 打印 commit sha 与 `git push --follow-tags`（不执行）
```

自动发现规则：根 `package.json` + 按名字排序的 `packages/*/package.json`（与
`pnpm-workspace.yaml` 的 `packages/*` 对齐）。新增能力包、聚合 bundle 包都自动纳入，
无需登记。`packages/` 不存在时只校验根。

## 交付物

- `VERSION`：`0.5.0` + 单个换行。
- `scripts/version.mjs`：`checkVersions` / `computeNext` / `rewriteManifestVersion` /
  `release` / `main`；`--root` 可在另一 checkout 上运行（测试与 CI 用）。
- `scripts/version.test.mjs`：`node:test`，22 个用例（夹具为临时目录，含一次性 git 仓库）。
- 根 `package.json`：`version:check`、`version:release`、`test:scripts`，`test` 串上脚本单测。
- 根与 `packages/dsh-kube`、`packages/dsh-remote-panel` 版本改为 0.5.0（`dsh-ssh` 已是 0.5.0）。
- `README.md`：能力表去掉硬编码版本、新增「版本与发布」；`AGENTS.md`：结构树、现状要点、
  构建与验证、提交前门禁。

## 风险与回滚

- 版本文件是纯文本：`git checkout -- VERSION package.json packages/*/package.json` 回到发布前；
  已创建的 tag 用 `git tag -d vX.Y.Z` 删除。
- commit 成功但 tag 失败时脚本不回滚 commit，只报错并打印补 tag 命令（宁可失败，不可假装成功）。
- `--dry-run` 仍会执行 git 前置检查：工作区有 tracked 改动时会以 1 退出（不写任何文件），
  这是有意的——发布计划本身依赖干净的工作区。
- 改版本不触碰 `pnpm-lock.yaml`（workspace 包之间目前没有依赖条目；将来用 `workspace:^` 时
  lockfile 记录的是 `link:` 规格，也不含版本号）。

## 验收对照

| 编号 | 检查 | 结果 |
| --- | --- | --- |
| AE-1 | `pnpm run version:check` | 通过：5 个文件（根 + 3 个子包 + VERSION）全为 0.5.0 |
| AE-2 | 临时把 `dsh-kube` 改成 0.1.0 后 check | 通过：退出 1，只指名 `packages/dsh-kube/package.json is 0.1.0 (expected 0.5.0)` |
| AE-3 | `pnpm run version:release --dry-run --no-git patch` | 通过：输出 `0.5.0 -> 0.5.1` 与逐文件计划，工作区无任何文件变化 |
| AE-4 | `pnpm test:scripts` | 通过：22/22（含一次性 git 仓库的 commit + annotated tag 集成用例） |
| AE-5 | 真实仓库只有预期文件变更、无 tag | 通过：变更/新增为 VERSION、4 个 package.json、scripts/version*.mjs、README.md、AGENTS.md、本笔记；`git tag --list` 为空 |
| AE-6 | `pnpm -r typecheck` / `pnpm -r test` / `pnpm -r build` / `pnpm sync-shared:check` | 见下（本次执行结论） |
| AE-7 | 真实 manifest 的临时 git 仓库跑 `release patch` | 通过：5 个文件改到 0.5.1，提交 `chore: release v0.5.1`，annotated tag `v0.5.1` 指向 HEAD，worktree 干净 |

AE-6 结论：

- `pnpm -r typecheck`、`pnpm -r build`、`pnpm sync-shared:check`、`pnpm test:scripts` 全绿。
- `pnpm -r test`：`dsh-kube` 130/130、`dsh-remote-panel` 全绿、`dsh-ssh` 354/357。3 个失败都是
  **真实 sshd 的 SFTP 用例**（`uploads, lists, and downloads files`、`operator recursively
  uploads nested subdirectories to a real sshd`、`dshSsh transfers over a real sshd`），报
  `read ECONNRESET`。这是仓库根 AGENTS / README 已记录的环境限制（DSH 沙箱内 macOS
  sshd 的 `sandbox_init` 被拒），与本轮改动无关：本轮只改版本字符串、脚本与文档，
  未触及任何包源码；这类用例需以宿主完整权限运行。
