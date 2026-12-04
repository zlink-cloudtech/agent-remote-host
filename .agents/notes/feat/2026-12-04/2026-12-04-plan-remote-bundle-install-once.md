# 远程能力「一次安装」聚合 bundle 设计与实施计划 · 2026-12-04

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `feat/bundle-install-once`，提交 `a21e634` 与 `40d4ccd`；未开 PR、未发布 npm） |
| 日期 | 2026-12-04 |
| 需求 | 无独立 PRD：本次只改分发与安装体验，不引入新能力 |
| 范围 | 新增聚合 bundle `@zlink-cloudtech/dsh-remote`（含 `packages/dsh-remote/`）、一致性守卫 `pnpm check:bundle`、README/AGENTS 同步 |
| 不做 | 不合并三个能力包源码；不改任何能力包的运行时逻辑、配置 schema 与 row id；不发布 npm；不加 CI workflow；不动 `dsh-remote-core` 的规划 |

现状：三个包各自声明 `dsh.bundle.patch`，profile 因此把它们当成三个独立 bundle 层，装齐远程能力要三条命令：

```sh
dsh plugin --profile web add link:.../packages/dsh-remote-panel
dsh plugin --profile web add link:.../packages/dsh-ssh
dsh plugin --profile web add link:.../packages/dsh-kube
```

这三行其实是同一套能力的分发组合，缺省应当一次装上。

## 0. 决策记录

| 编号 | 决策 | 依据 |
| --- | --- | --- |
| D1 | 用「聚合 bundle」承载分发：不把三个包合成一个大包，也不在单包里改用子路径 row（`pkg/ssh`、`pkg/kube`） | client 半区是「一包一浏览器 bundle」：`dsh-client-modules` 按 Loader entry 名对账 `dsh.client`，不同活跃源解析到同一包名会被拒绝；三个能力都有 client 半区，必须保持三个包 |
| D2 | 聚合包只做分发层（patch + `dependencies` + locale/icon），不写运行时逻辑、不持有侧边栏或一级标签 | 不改变「壳（`dsh-remote-panel`）+ 能力（`dsh-ssh` / `dsh-kube`）」分层；装、卸都可逆，能力包仍能单独安装 |
| D3 | 聚合包必须把三个能力包写进自己的 `dependencies` | 只有被 bundle 的 `dependencies`/`optionalDependencies` 声明，patch 插入的 row 才会绑定到该 bundle 目录解析出的拷贝；写在 `peerDependencies`/`devDependencies` 不绑定，会回落到 profile 的 `node_modules` 查找（§2 引文） |
| D4 | 聚合 patch 使用**带命名空间**的 row id（`remote-shell` / `remote-ssh` / `remote-kube`），不复用各能力包自有的 `remote-panel` / `ssh` / `kube` | `cordis-plugin-include/src/patch.ts:142-153` 的 `insert` 无条件 `push`，同 id 会插入两行且 id→entry 映射后写覆盖，`routeJournal` / `writePluginEnabled` 的 id 定位随之歧义；`shared/host/mount-once.ts` 记录上一代聚合（`dsh-web-all`）正是靠 `web-ui-*` 命名空间才允许与单装并存 |
| D5 | 依赖规格用 `workspace:^` | workspace 内自动链接；`pnpm publish` 时由 pnpm 改写为真实版本区间，无需手工同步版本 |
| D6 | 聚合包与「单独安装能力包」**可以共存**，不再声明二选一 | `dsh-app-boot/README.md:143`：同名包绑到 `dsh.profile.bundles` 顺序里第一个插入并声明它的 bundle，另一 bundle 只在「声明了不同区间且解析到另一份拷贝」时才写 `bundlePluginWarnings`，同区间不比较；`mount-once.ts` 让第二个 mount 排队，保证单实例 |
| D7 | 增加 `pnpm check:bundle` 守卫，并配 `scripts/check-bundle.test.mjs`（登记进根 `test:scripts`） | 防止以后新增第 4 个能力包时又退回「装三次」；风格对齐 `scripts/sync-shared.mjs --check` 与已有的 `version.test.mjs` / `sync-shared.test.mjs` 脚本测试惯例 |
| D8 | 聚合包版本直接取根 `VERSION`（当前 `0.5.0`），不另起 `0.1.0` | `chore: add VERSION as the single version source` 之后，`pnpm version:check` 要求根与每个 `packages/*/package.json` 与 `VERSION` 一致；`version:release` 按 `packages/*` 自动发现新包，无需登记 |
| D9 | 聚合包不写 `build` / `typecheck` / `test` 脚本，不建 tsconfig，也不消费 `shared/**` | 它没有 TypeScript 源码；`pnpm -r` 只跑声明了脚本的包；`sync-shared.mjs --check` 只遍历 `MANIFEST`，聚合包无需 `.gitignore` 条目 |

### 0.1 复核记录（2026-12-04 15:37 之后）

本计划初稿写于 14:06，其后 5 个提交落地，逐项核对结论：

| 提交 | 对计划的影响 |
| --- | --- |
| `docs: scope root AGENTS to global conventions` | 根 AGENTS 结构重排，编辑锚点行号位移（见 §3.2） |
| `chore: add VERSION as the single version source` | 版本必须 `0.5.0`（D8）；门禁多一项 `version:check`；「四项门禁」失效 |
| `chore: generate shared copies at build time` | 生成副本不入库；聚合包按 D9 不参与，`MANIFEST` 与 `.gitignore` 无需改 |
| `docs: record shared-copies build-time sync plan` | 根 AGENTS / README 的「构建与验证」段落已重写，命令块需补 `check:bundle` |
| `chore: update plugin icons` | ssh / kube 图标换成新风格；聚合图标按当前 `dsh-remote-panel/icon.svg` 的壳层风格产出 |

机制侧证据复核后无需改引文，反而解决了初稿遗留的两处「待实测」（见 D4、D6 与 §5）。

临时缓解（本轮不改代码也能立刻用）：`dsh plugin` 把剩余参数**原样转发 pnpm**，所以一次 `add` 多个规格即可，`runPluginCommand → runProfilePnpm` 成功后会 `reconcile()` 把所有新声明的 bundle 追加进 `dsh.profile.bundles`：

```sh
dsh plugin --profile web add \
  link:$PWD/packages/dsh-remote-panel \
  link:$PWD/packages/dsh-ssh \
  link:$PWD/packages/dsh-kube
```

## 1. 目标与验收口径

目标：一条命令装齐「远程」能力（壳 + SSH + K8s），卸载同样一条命令全部撤走。

1. `dsh plugin --profile web add link:<repo>/packages/dsh-remote` 一次成功，`dsh.profile.bundles` 只多出 1 项；
2. `dsh --profile web --dump-config` 出现 `# == @zlink-cloudtech/dsh-remote` 一个层，层内同时有 `remote-shell` / `remote-ssh` / `remote-kube` 三行；
3. 启动无 `skippedBundles`，无 `bundlePluginWarnings`；
4. dev 实例里侧边栏只有「远程」一个入口，一级标签 `SSH | K8s` 均可用；
5. Plugins 页显示 1 个 bundle 条目 + 它的 3 个 row（中英标题/描述、独立图标），bundle 详情回落本包 README；
6. `dsh plugin ... remove @zlink-cloudtech/dsh-remote` 后三行与侧边栏入口全部消失，无残留；
7. 单独安装每个能力包仍工作（回归）；聚合包与单装同时存在时：2 个 bundle、同名包只绑到第一个 bundle、只有一个活动实例，互不损坏；
8. `pnpm check:bundle` 通过、故意删一条依赖时失败；
9. 六项门禁全绿：`pnpm test`（含 `test:scripts`）/ `pnpm -r typecheck` / `pnpm -r build` / `pnpm sync-shared:check` / `pnpm version:check` / `pnpm check:bundle`。

## 2. 机制：为什么一条命令能装出三行

```
dsh plugin add link:<repo>/packages/dsh-remote
  → profile.package.json.dependencies += @zlink-cloudtech/dsh-remote（唯一新依赖）
  → reconcile()：新依赖声明了 dsh.bundle → dsh.profile.bundles += 该包
     （其余三个能力包只是它的传递依赖，不进入 bundles）
  → boot：聚合包的 patch 插入 3 行；runtime resolution 因为聚合包的 dependencies
     把 3 个包名绑定到「从聚合包目录解析出的那份拷贝」
  → host 半区：三个插件各自 apply()；client 半区：三个包各自的 dsh.client
     → 各自 /plugins/<pkg>/client.js，按 entry 名对账互不冲突
```

关键引文：

- 绑定规则：`@deepseek-ai/dsh-app-boot/README.md:143`——「A plugin row that a bundle inserts … resolves as an import of that bundle does when the bundle's `package.json` declares the package under `dependencies` or `optionalDependencies`」；实现见 `dsh-app-boot/src/profile.ts:479-498`（`mergeBundlePlugins` / `insertedPackageNames`）。第 144 条：只声明在 peer/devDependencies 或不声明 → 不绑定，回落到 profile 目录查找。
- 同名包的先后：同一 README 第 143 条后半——后到的 bundle 只有「声明另一区间且触及另一份拷贝」才写 `bundlePluginWarnings`，**同区间不比较**；绑定始终是 `dsh.profile.bundles` 顺序里第一个。
- patch 的 `insert` 语义：`@deepseek-ai/cordis-plugin-include/src/patch.ts:142-153`——无条件 `push` 进列表，`mount()` 里的 id 映射后写覆盖。同 id 双插不是「合并」，是两行抢一个 id。
- 单实例：`shared/host/mount-once.ts`——同一包名的第二个 mount 变成 no-op 并排队，持有者释放后重放；上一代聚合靠给子行 id 加命名空间（`web-ui-*`）实现「聚合 + 单装并存」。
- 官方先例：`@deepseek-ai/dsh-base` 用一份 patch 插入 100+ 行、`dependencies` 声明 102 个包；`@deepseek-ai/dsh-web-app` 同理（163 个依赖）。bundle 自身可以没有任何运行时逻辑（`dsh-base/lib/index.js` 就是 `export {}`）。
- client 半区一包一 bundle：`@deepseek-ai/dsh-client-modules/README.md:112`（“Distinct active Loader sources resolving to one package name are rejected”）。
- `link:` 安装的前置：`@deepseek-ai/dsh-plugin-manager/README.md:54`——linked 包用 checkout 自己的依赖与 peer，需先 `pnpm install` + `pnpm run build`；重启/重建仍是改代码后的必要步骤。

## 3. 包与文件清单

### 3.1 新增 `packages/dsh-remote/`（`@zlink-cloudtech/dsh-remote` 0.5.0）

`package.json`：

```json
{
  "name": "@zlink-cloudtech/dsh-remote",
  "version": "0.5.0",
  "description": "One install for the remote shell and its SSH and Kubernetes capabilities: a distribution bundle that mounts @zlink-cloudtech/dsh-remote-panel, dsh-ssh and dsh-kube together.",
  "icon": "icon.svg",
  "type": "module",
  "packageManager": "pnpm@12.23.0",
  "engines": { "node": "^24.22.3 || >=26.13.1" },
  "main": "index.js",
  "exports": {
    ".": "./index.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/en.json": "./locale/en.json",
    "./locale/zh.json": "./locale/zh.json",
    "./package.json": "./package.json"
  },
  "dsh": {
    "engines": { "dsh": ">=0.2.3-alpha.3" },
    "bundle": { "patch": "./cordis.patch.yml" }
  },
  "dependencies": {
    "@zlink-cloudtech/dsh-remote-panel": "workspace:^",
    "@zlink-cloudtech/dsh-ssh": "workspace:^",
    "@zlink-cloudtech/dsh-kube": "workspace:^"
  },
  "files": ["index.js", "cordis.patch.yml", "locale", "icon.svg", "README.md", "LICENSE"],
  "license": "MIT"
}
```

要点：`dependencies` 是机制要求（不声明就不绑定）；不声明 `dsh.client`（本包没有浏览器半区）；不写 `build`/`typecheck`/`test` 脚本，不建 tsconfig（`pnpm -r` 自动跳过，见 D9）；`version` 与根 `VERSION` 一致（D8）。`exports` 逐项列举，与三个兄弟包写法一致。

`cordis.patch.yml`（壳在前、能力包在后；row id 带命名空间，见 D4）：

```yaml
# The dsh-remote distribution bundle: one install mounts the remote shell and
# every capability it hosts. Row ids are namespaced on purpose (remote-*): a
# standalone install of a capability package inserts its own row id, so the
# aggregate and the standalone install coexist instead of colliding on one id.
# Rows are bound to the packages this bundle declares under dependencies
# (app-boot bundle-plugin binding).
- insert:
    - id: remote-shell
      name: '@zlink-cloudtech/dsh-remote-panel'
    - id: remote-ssh
      name: '@zlink-cloudtech/dsh-ssh'
    - id: remote-kube
      name: '@zlink-cloudtech/dsh-kube'
```

`index.js`：只 `export {}` 并注释「分发 bundle 自身不挂载任何插件」，对齐 `@deepseek-ai/dsh-base`。

`locale/en.json` / `locale/zh.json`：`meta.title`（Remote operations / 远程运维）与 `meta.description`（一次安装包含壳 + SSH + K8s，可与单独安装共存）。不设 `meta.detail`，bundle 详情页按 DSH 规则回落本包 README（`dsh-plugin-manager/README.md:110`）。

`icon.svg`：仓库自有的聚合图标，单色 `currentColor` stroke、`viewBox="0 0 16 16"`，对齐当前 `dsh-remote-panel/icon.svg` 的壳层风格；不复用 ssh 的终端图标与 kube 的品牌色。

`README.md` / `README.zh.md` / `README.i18n.yaml` / `AGENTS.md` / `LICENSE`：身份、包含哪些包、一条命令、先 `pnpm install && pnpm -r build` 再 `link:`、与单独安装的可共存关系、`remote-*` row id 是稳定契约、已知限制（§5）。README 双语成对，改完用 `git hash-object` 重算 `README.i18n.yaml` 的 blob 哈希。

### 3.2 修改

| 文件 | 改动 |
| --- | --- |
| 根 `package.json` | 新增脚本 `"check:bundle": "node scripts/check-bundle.mjs"`；`test:scripts` 追加 `scripts/check-bundle.test.mjs` |
| `scripts/check-bundle.mjs` | 新增一致性守卫（§4） |
| `scripts/check-bundle.test.mjs` | 新增守卫单测（§4） |
| `pnpm-lock.yaml` | `pnpm install` 后提交（新增 `packages/dsh-remote` importer） |
| 根 `README.md` | 能力包表后加「一次安装」小节：聚合包一条命令为主，三包单独安装为可选且可共存；本地安装前先 build；开发命令块（L44–51）加 `pnpm check:bundle`。**根 README 只有中文单文件，没有 `README.zh.md` / `README.i18n.yaml`** |
| 根 `AGENTS.md` | 结构树（L13–32）加 `dsh-remote/` 与 `scripts/check-bundle.mjs`；「新增一个远端能力包」（L167–188）追加第 7 条「同时登记到聚合包的 patch 与 dependencies，并跑 `pnpm check:bundle`」；「构建与验证」（L202–214）命令块加 `pnpm check:bundle`；L236 提交门禁句补 `check:bundle`；版本段（L229–233）注明聚合包随 `version:release` 一起升 |
| `packages/dsh-remote-panel/README{,.zh}.md` | Install 段（L57–61 / 中文对应段）：聚合包为首选，单独安装为可选 |
| `packages/dsh-kube/README{,.zh}.md` | 同上（L71–78 / 中文对应段） |
| `packages/dsh-ssh/README{,.zh}.md` | 同上；把 L64 / 中文 L64 的旧名 `@zlink-cloudtech/dsh-web-all` 替换为 `@zlink-cloudtech/dsh-remote` |
| 三个包的 `README.i18n.yaml` | 用 `git hash-object` 重算被改一侧的 blob 哈希（仓库内没有 `verify-docs.mjs`，不引用它） |

`shared/` 与 `scripts/sync-shared.mjs` 的 `MANIFEST` 不改（聚合包不消费 shared，`--check` 只遍历 `MANIFEST`）。

## 4. 一致性守卫 `scripts/check-bundle.mjs`

零第三方依赖（不引 YAML 解析器，用文本断言），风格对齐 `sync-shared.mjs --check`：

1. 扫描 `packages/*/package.json`：`capabilities` = 声明了 `dsh.bundle.patch` 且不是 `@zlink-cloudtech/dsh-remote` 的包；`aggregate` = 固定名 `@zlink-cloudtech/dsh-remote`。
2. 断言 `aggregate.dependencies` 的集合与 `capabilities` 的集合完全相同：缺包、多出非能力包、自引用都要失败。
3. 从 `aggregate` 的 `cordis.patch.yml` 解析 `(id, name)` 行对：每个能力包名恰有一行；`id` 互不相同、全部以 `remote-` 开头，且不等于该能力包自己 patch 的 row id（命名空间仍在）。
4. 从每个能力包自己的 `cordis.patch.yml` 解析它的 row，断言恰有一行且 `name` 等于包名（row id 不得漂移）。
5. 断言 `aggregate` 声明了 `dsh.engines.dsh`，且每个能力包的 `dsh.engines.dsh` 与它相等（当前均为 `>=0.2.3-alpha.3`）。
6. 失败信息必须点名：缺哪个包、哪条 row、该补哪一行；退出码 1。

`scripts/check-bundle.test.mjs` 用临时目录构造 manifest/patch 夹具，覆盖：全部一致、缺依赖、多依赖、row 重复、row id 与能力包冲突、`engines.dsh` 漂移。登记进根 `test:scripts` 才会被 `pnpm test` 跑到。

## 5. 边界情况与失败模式

| 场景 | 行为 | 处理 |
| --- | --- | --- |
| 聚合包与某个能力包同时安装 | 两个 bundle 各插一行（`remote-ssh` 与 `ssh`）；同名包按 `dsh.profile.bundles` 顺序绑到第一个声明它的 bundle；同区间不产生 `bundlePluginWarnings`；`mountOnce` 让第二个 mount 排队，只留一个活动实例 | 文档写清「可共存」；`check:bundle` 守住命名空间；实测回填本节 |
| 只装聚合包、后装单包 | 后装的行先 mount，已有实例占着包名 → 新 mount 排队 | 行为同上；卸载任一 bundle 后排队者重放，无需重启 |
| 克隆后未 `pnpm install` 就 `link:` 安装 | 三个 row 绑定的包解析不到，激活失败（`link:` 只建符号链接，不代装被链接包的依赖） | README 首行要求 `pnpm install && pnpm -r build`；失败要报错，不降级 |
| 能力包升版、聚合包没跟上 | 依赖区间仍能解析到旧拷贝 | 依赖用 `workspace:^`；跨大版本升级同批升聚合包版本与依赖；`version:check` 挡版本漂移 |
| npm 发布顺序 | 聚合包先发会解析不到依赖 | 先发三个能力包，再发聚合包；本次不发布 |
| 卸载 | `remove` 撤销层并删除依赖，传递依赖随之移除 | 自验确认无残留 row、无残留侧边栏入口 |
| 改能力包源码（本地链接） | 下次 recomposition 重载；`set_plugin(enabled: true)` 可强制 recomposition | 不需要重启宿主进程；client 半区按现有 HMR 规则刷新 |
| 新增第 4 个能力包 | 聚合包漏登记 → `check:bundle` 失败并点名 | 按 AGENTS「新增一个远端能力包」第 7 条同批登记 |

## 6. 测试与验收步骤

按全局规范用一次性 HOME，不在默认 `~/.dsh` 验收：

1. `pnpm install`；`pnpm check:bundle`；故意删掉聚合包的一条 dependency 再跑一次，确认失败，然后恢复。
2. 门禁：`pnpm test`（含 `test:scripts`）/ `pnpm -r typecheck` / `pnpm -r build` / `pnpm sync-shared:check` / `pnpm version:check`（真实 sshd 的 3 个 SFTP 用例在沙箱内失败属已知环境限制）。
3. `DSH_HOME=~/.dsh-dev-dsh-remote-install-once dsh --profile web --dump-config >/dev/null` 只初始化。
4. `DSH_HOME=... dsh plugin --profile web add link:$PWD/packages/dsh-remote`，检查退出码与 `.plugin-manager/logs`。
5. `DSH_HOME=... dsh --profile web --dump-config`：单层三行、无告警。
6. `DSH_HOME=... dsh web --port 3181`（避开 3080）：侧边栏「远程」+ `SSH | K8s`、`/api/dsh-ssh/*` 与 `/api/dsh-kube/*`、Plugins 页 1 个 bundle（3 行、中英文案、图标）、语言切换、详情页回落 README。
7. 双装：再 `add link:$PWD/packages/dsh-ssh`，确认 2 个 bundle、4 行、同名包只起一个实例（路由不冲突、boot 无失败）、无 warning。
8. 回归：另一个一次性 HOME 只装 `packages/dsh-ssh`，确认它仍自带侧边栏入口并可用。
9. 卸载：`remove @zlink-cloudtech/dsh-remote` 后 row 与入口全消失。
10. 记录实测项/未覆盖项（真实远端 SSH、集群操作等），询问用户是否手工验收；通过后停服务并删除临时 HOME。

### 6.1 实测记录（2026-12-04，分支 `feat/bundle-install-once`）

门禁：

| 命令 | 结果 |
| --- | --- |
| `pnpm test:scripts` | 45/45 通过（含新增的 `scripts/check-bundle.test.mjs` 13 例） |
| `pnpm -r test` | 354/357；3 个失败是 `dsh-ssh` 的真实 sshd SFTP 用例（`ECONNRESET`，macOS sshd 在 DSH 沙箱内 `sandbox_init` 被拒，属已知环境限制，本次未改 ssh 代码） |
| `pnpm -r typecheck` / `pnpm -r build` | 通过 |
| `pnpm sync-shared:check` | 通过（干净工作树先 `pnpm sync-shared` 生成 18 份副本） |
| `pnpm version:check` | 6 个文件均为 0.5.0 |
| `pnpm check:bundle` | 通过；故意删掉一条 dependency 后 exit 1 并点名 `@zlink-cloudtech/dsh-kube`，恢复后通过 |

一次性实例（`DSH_HOME=<repo>/.dev-home/dsh-remote-install-once`，仓库 `.gitignore` 的本地验收目录，不碰默认 `~/.dsh`；端口 3181）：

| 场景 | 结果 |
| --- | --- |
| `dsh plugin --profile web add link:$(pwd)/packages/dsh-remote` | exit 0；`dsh.profile.bundles` 只新增 `@zlink-cloudtech/dsh-remote` 一项 |
| `--dump-config` | 只多一层 `# == @zlink-cloudtech/dsh-remote`，层内 `remote-shell` / `remote-ssh` / `remote-kube` 三行；stderr 无 `skippedBundles` / `bundlePluginWarnings` |
| `dsh web --port 3181` | 页面 200；boot graph 同时含三个 `@zlink-cloudtech/dsh-*` client bundle，应用 combo 200（约 4.3 MB）；`/api/dsh-ssh/hosts` → 200 `{"hosts":[]}`，`/api/dsh-kube/clusters` → 200 `{"clusters":[]}` |
| 双装（再 `add link:.../packages/dsh-ssh`） | 2 个 bundle、4 行（`remote-*` 三行 + `ssh` 一行）；重启后两个 API 仍 200，boot graph 里每个包仍只有**一个**模块条目（client 半区按包名去重），说明 `mountOnce` 单实例生效、无告警 |
| 卸载聚合包 | 只剩 `ssh` 行；`bundles` 只剩 base / web-app / ssh；重启后 `/api/dsh-ssh/hosts` 200、`/api/dsh-kube/clusters` 404（符合未安装），boot graph 只剩 `dsh-ssh` |
| 再卸单装 | 无任何 `zlink` 行与层，干净回退到默认 profile |

未覆盖：Plugins 页的条目数 / 中英文案 / 图标、侧边栏「远程」入口与一级标签、语言切换——自动化只验证到 boot graph、路由与组合结果；本轮由用户选择跳过手工验收（视为通过），下次在真实 GUI 里改动聚合层时应补这一眼。真实远端 SSH 与真实集群操作不在本次范围。
## 7. 实施顺序与门禁

1. 建分支 `feat/bundle-install-once`；把本笔记复制进工作树（初稿此前只在主 checkout 且未入库）；
2. `packages/dsh-remote/` 四件套（`package.json`、`cordis.patch.yml`、`index.js`、locale + icon）与 README/AGENTS；
3. `pnpm install`（链接 workspace 依赖、更新锁文件）；
4. `scripts/check-bundle.mjs` + `scripts/check-bundle.test.mjs` + 根脚本，跑通并做一次「故意破坏」验证；
5. 文档同步与 `README.i18n.yaml` 哈希；
6. 六项门禁；
7. 隔离实例验收（§6）；
8. 回填本笔记的「状态」与实测小节（风格同 `2026-12-03-plan-kube-context-switcher.md` §9），提交：实现改动 `feat: add the dsh-remote aggregate bundle`，笔记 `docs: record remote bundle install-once plan`（仓库提交历史为英文，subject 用英文）。

## 8. 风险与未排期

- 双装的「可共存」只由 `mountOnce` 与命名空间 id 保证，DSH 不会阻止双装；实测结论必须回填 §5，不要靠推断。若实测发现第二个 mount 排队期间有可观测副作用（例如 client 半区入口闪断），退化方案是回到「同 id + 文档写死二选一」，但那会重新引入 id 冲突，需在笔记里记录取舍。
- `workspace:^` 依赖在 registry 安装路径下依赖 `pnpm publish` 的改写；本地 `link:` 路径依赖仓库自身的 `node_modules`。两条路径都要求「先 install 再装」。
- 未排期：npm 发布与发布顺序自动化、CI workflow、`dsh-remote-core` 公共包提取、在聚合层预设能力配置、市场条目里的一键安装、把 `check:bundle` 扩展为「patch 行 ↔ locale 键 ↔ 图标」全量守卫。

## 9. 参考证据

| 主题 | 位置 |
| --- | --- |
| bundle 插入 row 的绑定规则 | `@deepseek-ai/dsh-app-boot/README.md:143`（同名包先后与 `bundlePluginWarnings` 同段；未绑定的回落见第 144 条）；实现 `dsh-app-boot/src/profile.ts:479-498` |
| patch `insert` 无语义合并 | `@deepseek-ai/cordis-plugin-include/src/patch.ts:105-160`（`applyPatches`；`insert` 无条件 push，id 映射后写覆盖） |
| 单实例与命名空间先例 | `shared/host/mount-once.ts` 文件头（`dsh-web-all` 的 `web-ui-*` 行名前缀、排队重放） |
| 官方聚合先例 | `@deepseek-ai/dsh-base`（patch 100+ 行 / 102 个 dependencies / `lib/index.js` 为 `export {}`）、`@deepseek-ai/dsh-web-app`（163 个依赖） |
| client 半区一包一 bundle | `@deepseek-ai/dsh-client-modules/README.md:112`（同包名多活跃源被拒绝；`dsh.client` + `./client` 契约） |
| 安装时如何选中 bundle | `@deepseek-ai/dsh-plugin-manager/src/operations.ts:96-128`（`reconcile()`：新依赖声明了 `dsh.bundle` 才进 `dsh.profile.bundles`）；CLI 直通 pnpm 后同样 `reconcile`（`src/operations.ts:567`） |
| `link:` 安装前置 | `@deepseek-ai/dsh-plugin-manager/README.md:54`（linked 包用 checkout 的依赖与 peer，需先 `pnpm install` + build） |
| bundle 详情页回落 | `@deepseek-ai/dsh-plugin-manager/README.md:110`（`meta.detail` 否则 README） |
| 本仓既有安装说明 | 根 `README.md` 安装段；根 `AGENTS.md`「新增一个远端能力包」 |
