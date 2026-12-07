| 项 | 内容 |
| --- | --- |
| 状态 | 实施中（2026-12-05，本地验证通过，待 PR） |
| 日期 | 2026-12-05 |
| 需求 | 无独立 PRD：CI 与 npm 发布属流程 / 分发类改动 |
| 范围 | `.github/workflows/ci.yml`（lint → build → test）、`.github/workflows/release.yml`（tag / 手动触发，构建 + npm 发布 + GitHub Release）、根 `lint` 脚本与文档 |
| 不做 | 代码风格 linter / formatter、覆盖率门禁、npm provenance、在 CI 内创建 tag、分支保护与 Dependabot |

# CI 与 npm 发布流水线

## 背景

仓库此前没有任何 CI，所有门禁靠本地手工执行；`version:release` 只生成 commit 与
annotated tag，发布后的构建、npm 上传和 GitHub Release 都没有自动化。本记录固定这次
CI / Release 的边界与决策。

## 决策

| 编号 | 决策 | 依据 |
| --- | --- | --- |
| D-1 | `ci.yml` 与 `release.yml` 两个独立 workflow | release 不复用 CI；main 必须保持 CI 绿是流程约束 |
| D-2 | build 执行 `pnpm build`，不写 `pnpm -r build` | 根脚本 `a6cbec0` 起先整仓 sync-shared，再递归构建 |
| D-3 | release 只做 `pnpm version:check` + `pnpm build`，不重跑 lint/test | 测试门禁属于 main CI；发布只校验版本与产物 |
| D-4 | npm 按依赖拓扑逐包发布，已存在的同版本跳过 | 同版本不可重发；手动重跑要能从「npm 已发布、Release 失败」继续 |
| D-5 | 认证用 `setup-node` 的 `registry-url` + `NODE_AUTH_TOKEN: secrets.NPM_TOKEN` | 不落盘自定义 `.npmrc`；scope 权限由 token 控制 |
| D-6 | test 固定 macOS，并先 `test -x /usr/sbin/sshd` | 真实 sshd SFTP 用例必须实际执行，缺 sshd 时失败而非静默 skip |
| D-7 | Release 用 runner 自带 `gh` | 不引入第三方 release action |
| D-8 | 顶层 `contents: read`，release job 单独 `contents: write` | 最小权限 |

被否方案：

- release 复用 `ci.yml`（`workflow_call`）：会重复跑 macOS 测试；main CI 绿已是流程前提。
- 只建 GitHub Release、不发布 npm：无法完成 registry 分发；`dsh-remote` 的
  `workspace:^` 依赖也只有 `pnpm publish` 才会改写。
- 用 `pnpm -r publish` 一把梭：任一版本已存在就整体失败，手动重跑无法完成 Release。

## 流程

1. `version:release <target>` 生成版本提交与 `vX.Y.Z` tag，维护者 `git push --follow-tags`。
2. `Release` 的 prepare：校验 tag 形如 `vX.Y.Z`；手动触发时还要求 tag 已存在。
3. publish：checkout tag → `pnpm version:check` → `pnpm build` → 对每个包查
   `npm view <name>@<version>`，未发布的用 `pnpm -r --sort --filter ... publish
   --access public --no-git-checks` 发布。
4. release：`gh release create --verify-tag --generate-notes`。

## 风险与回滚

- npm 版本不可撤销：发布前必须确认 tag 与 `VERSION` 一致；发布错了只能 deprecate 并
  发新版本。
- token 权限不足时 publish 失败，Release 不会创建；修复 secret 后手动重跑，已发布版本会被
  跳过。
- macOS runner 是 test 的硬依赖；若 runner 不再提供 `/usr/sbin/sshd`，改用自托管 macOS
  runner，不能改成 skip。
- 回滚 workflow 只需删除两个 `.github/workflows/*.yml` 与根 `lint` 脚本；不影响包内容。

## 验收对照

| 编号 | 验收标准 |
| --- | --- |
| AE-1 | PR / main push 触发 CI，lint → build → test 全绿，build 日志先出现根 sync-shared |
| AE-2 | test 在 macOS 上执行完整套件，3 个真实 sshd SFTP 用例实际运行并通过 |
| AE-3 | 推送 `v0.5.0` 后 Release 完成构建、四包发布 npm、创建 GitHub Release |
| AE-4 | `npm view @zlink-cloudtech/dsh-remote@0.5.0 dependencies` 显示 `^0.5.0` 而非 `workspace:^` |
| AE-5 | Actions → Release → Run workflow 输入 `v0.5.0` 可重跑；已发布版本被跳过 |
| AE-6 | 输入 `0.6.0` 或不存在的 tag 时 prepare 失败并给出明确错误 |
| AE-7 | tag 与 `VERSION` 不一致时 publish 失败且不创建 Release |
| AE-8 | 本地 `pnpm lint`、`pnpm build`、`pnpm test` 通过 |

## 验证记录（2026-12-05）

- `pnpm lint` 通过（typecheck / sync-shared:check / version:check / check:bundle）。
- `pnpm build` 通过；日志首行是根 `node scripts/sync-shared.mjs && pnpm -r build`，随后重建
  18 个生成副本。
- `pnpm -r test`：panel 26/26、kube 174/174、ssh 354/357；失败的 3 个都是沙箱内真实 sshd
  的 SFTP 用例。`pnpm test:scripts` 45/45。
- 合并前宿主权限下 `pnpm test` 为 558/558；合并后 `packages/dsh-ssh` 无改动
  （`git diff 116f4a9..main -- packages/dsh-ssh` 为空），新增的 kube 用例在沙箱内通过。
- 发布命令 dry-run 成功：`pnpm -r --sort --filter ... publish --dry-run --access public --no-git-checks`
  按 kube → panel → ssh → remote 顺序执行。
- `pnpm pack` 出的 `dsh-remote` tarball 中 dependencies 已改写为 `^0.5.0`。
- 两个 workflow 通过 Ruby YAML 解析；GitHub 语义校验以 PR 首次运行为准。
