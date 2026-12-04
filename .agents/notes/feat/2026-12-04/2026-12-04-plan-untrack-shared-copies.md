# 生成副本不入库、构建前同步（shared/ 为唯一源）· 2026-12-04

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `chore/untrack-shared-copies`，未提 PR） |
| 日期 | 2026-12-04 |
| 需求 | 无独立 PRD：只改生成物入库策略与构建脚本，插件运行时行为不变 |
| 范围 | 三个包内 18 个 `shared/**` 生成副本改为 `.gitignore` 忽略；`scripts/sync-shared.mjs` 增加按包作用域、原子写与 git 忽略审计；`build` / `typecheck` / `test` / `watch` 入口自动重建；文档与门禁同步 |
| 不做 | 不改插件运行时逻辑、配置 schema、服务契约、locale；不重写 git 历史；npm 发布（`prepack`）与 CI workflow 未排期；watch 下 `shared/**` 变更不自动重生成 |

背景：`shared/**` 是跨包共享设施的唯一事实源，各包 `src/` 下的副本原先一并入库。副本是机械投影，改动会以重复 diff 出现在 review 里；真正需要 review 的只有 `shared/`。把副本改成生成物后，还需要保证任何读源码的入口都不会踩到缺失或过期的副本。

## 决策记录

| 编号 | 决策 | 依据 / 被否方案 |
| --- | --- | --- |
| D-1 | 副本不入库，写入每个包自己的 `.gitignore` | 副本是机械投影，入库只带来重复 review 与漂移；包级 ignore 让包自包含。被否：继续入库 + `--check`（即现状） |
| D-2 | ignore 规则逐条锚定（`/src/dsh-home.ts`），不用宽通配 | 宽通配（如 `src/*.ts`）会误伤真实源码；逐条也让目标清单可读。被否：根 `.gitignore` 统一列表（与包边界脱节） |
| D-3 | `.gitignore` 手写，不交给脚本生成 | 生成会让 build 改写受控文件、扩大脚本职责；漏配由 `--check` 的 git 审计和单测兜底。被否：sync 生成 ignore 文件 |
| D-4 | 同步挂在每个包的 `build` / `watch` / `typecheck` / `test` 脚本开头 | 副本不在库里，任何直接读源码的入口在干净 clone 上都会缺模块；包级脚本是唯一稳定入口，`pnpm --filter <pkg> <task>` 也能工作。被否：只挂根 `build`（`pnpm -r typecheck` 先跑即红）；`prepare`（依赖 pnpm 生命周期默认值） |
| D-5 | 脚本按 cwd 收窄作用域：在 `packages/<pkg>` 下只写本包目标 | `pnpm -r` 并行执行包脚本，全量写会让多个进程同时写同一副本（存在读到半文件的竞态）。被否：根先全量 sync、子脚本不再 sync（`--filter` 单包路径失效） |
| D-6 | 副本写入改 tmp + rename | 与 D-5 互补：即使人为并发（另开 `pnpm sync-shared`），读者也只见完整文件 |
| D-7 | `--check` 升级为「内容一致 + 被 git 忽略」；新增目标是唯一需要人工补 `.gitignore` 的地方 | 防止以后往 `MANIFEST` 加目标却忘记忽略，副本被 `git add` 悄悄入库 |
| D-8 | 只 `git rm --cached`，不删工作区文件、不改写历史 | 旧提交仍含副本属既有历史；工作区副本由脚本随时重建 |

## 架构与数据流

```
shared/{host,client}/*.ts ──(scripts/sync-shared.mjs，原子写)──► packages/<pkg>/src/**（git 忽略）
   ▲ review / edit                                              │
   └──────── pnpm build / typecheck / test 入口自动重建 ◄────────┘
```

- 根目录调用 = 全量 18 个目标；`packages/<pkg>` 下调用 = 该包的目标（8 / 8 / 2）。
- `--check` 先比对内容（缺失、header 损坏、内容漂移），再 `git check-ignore --no-index --stdin` 审计忽略覆盖；非 git 目录（源码 tarball）自动跳过审计。
- 符号链接根（macOS `/tmp`、`/var`）在审计前按 `realpath` 对齐 git 的 top-level，避免相对路径落到仓库外。

## 实施步骤（已完成）

1. 建分支 `chore/untrack-shared-copies`；三个包 `.gitignore` 逐条列出副本；`git rm --cached` 18 个文件（磁盘保留）。
2. 重写 `scripts/sync-shared.mjs`：`scopeFor` / `scopedEntries`、tmp+rename 原子写、`auditIgnored`、`--check` 新语义、默认运行的忽略告警。
3. 三个包 `build` / `watch` / `typecheck` / `test` / `test:watch` 前置同步；根 `test:scripts` 纳入新测试文件。
4. 新增 `scripts/sync-shared.test.mjs`（10 个用例）：渲染往返、全量/作用域写入、missing/mangled/drifted、忽略审计、非 git 跳过、无残留 tmp、真实仓库忽略覆盖。
5. 文档：根 `AGENTS.md`、根 `README.md`、三个包 `AGENTS.md`、本笔记。

## 风险与回滚

| 场景 | 行为 | 处理 |
| --- | --- | --- |
| 干净 clone 直接 `tsc`/`vitest`（绕过 pnpm 脚本） | 找不到副本模块 | 文档写明入口是 pnpm 脚本；全部门禁脚本内置同步 |
| `pnpm -r build` 并行 + 人工另跑 sync | 同文件并发写 | 作用域收窄 + 原子 rename，读者只见完整文件 |
| `MANIFEST` 新增目标忘补 `.gitignore` | 副本可能被 `git add` 入库 | `--check` 报 `not ignored`；单测断言真实仓库覆盖 |
| 非 git 环境（源码 tarball） | `git check-ignore` 不可用 | 审计返回 `checked:false`，只校验内容 |
| `git clean -xdf` / 换机器 | 副本消失 | 预期行为，下一次脚本运行重建 |
| watch 期间改 `shared/**` | 副本不自动刷新 | 已知限制：手动 `pnpm sync-shared`；watch 集成未排期 |
| 回滚 | 恢复被删副本入库、去掉脚本前置同步 | `git revert` 本分支两个提交即可；副本内容从未改变，回滚无数据风险 |

## 验收对照

| AE | 结果 |
| --- | --- |
| AE-1 `git ls-files` 不含 18 个副本，磁盘文件仍在 | 通过：提交后 `git ls-files` 0 条，工作区文件由脚本重建 |
| AE-2 `pnpm build` 后 `git status` 干净 | 通过：主工作区与临时 clone 均为空输出 |
| AE-3 临时 clone + install + build/typecheck/test 可跑 | 通过：clone 中 0 个副本 → `pnpm install --offline`（lockfile 未变）→ `pnpm -r typecheck` / `pnpm -r build` / `pnpm test:scripts` 全绿；删单个副本后 `pnpm --filter @zlink-cloudtech/dsh-kube typecheck` 自动重建并通过 |
| AE-4 `--check` 能报 drift / missing / not-ignored | 通过：三种破坏各返回退出码 1，恢复后 `all consumer copies in sync` |
| AE-5 门禁全绿 | 通过：`pnpm test:scripts` 32 个用例、`pnpm -r typecheck`、`pnpm -r build`、`pnpm version:check`；`pnpm -r test` 中 kube 130、panel 26 全过，ssh 354/357，仅 3 个真实 sshd 用例因沙箱 `sandbox_init` 被拒（`ECONNRESET`）失败，属既有环境限制 |
| AE-6 文档同批更新 | 通过：根 AGENTS/README、三个包 AGENTS、本笔记均已更新 |

## 未排期

- npm 发布：`files: ["src"]` 依赖发布前先 `pnpm build`，可后续加 `prepack` 再生成副本并校验。
- watch 模式下 `shared/**` 变更自动触发重生成。
- `shared/tsdown.client.ts`、`shared/vitest-client-aliases.ts`、`shared/web-platform.ts`、`shared/types/css-modules.d.ts` 是构建期直接 import 的共享源，不是包内副本，本轮未动。
