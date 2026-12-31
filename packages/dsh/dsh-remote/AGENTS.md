# AGENTS.md — dsh-remote

远程能力的**分发聚合包**：一个 patch + 三个 `dependencies`，把壳与 SSH / K8s 能力一次装齐。
它自己不是能力包，**不得**长成能力包。

## 边界

- **零运行时逻辑。** `index.js` 只有 `export {}`；不挂插件、不发布服务、不注册路由 / 工具 /
  侧边栏入口、不持有 client 半区（不声明 `dsh.client`）。
- **零源码依赖。** 不 import 任何能力包源码；与能力包的唯一关系是 `dependencies` 里的包名。
- **壳与能力的分层不变。** 侧边栏入口归 `dsh-remote-panel`，SSH / K8s 逻辑归各自能力包。

## `dependencies` 是机制，不是元数据

app-boot 只把 row 绑定到「声明在 `dependencies` / `optionalDependencies`」的包；写在
`peerDependencies` / `devDependencies` 会回落到 profile 的 `node_modules` 查找。所以：

1. 新增能力包时，**同批**把它加进 `dependencies` 与 `cordis.patch.yml`；
2. 依赖规格用 `workspace:^`，发布时由 pnpm 改写；
3. 改完跑 `pnpm check:bundle`（缺包、多包、漏行、row id 冲突、`engines.dsh` 漂移都会失败）。

## Row id 命名空间契约

聚合行用 `remote-shell` / `remote-ssh` / `remote-kube`，**不复用**能力包自己的
`remote-panel` / `ssh` / `kube`：patch 的 `insert` 不做同 id 合并，同 id 会真的插入两行，
而 `routeJournal` / `writePluginEnabled` 按 id 定位会歧义。id 是稳定契约，改名要走迁移说明。
命名空间让「聚合 + 单装」可以共存，单实例由各包的 `mountOnce` 保证。

## 版本与发布

版本取根目录 `VERSION`（`pnpm version:check` 校验，`pnpm version:release` 一并递增）；
不写 `build` / `typecheck` / `test` 脚本，不建 tsconfig，不消费 `shared/**`，因此不参与
`scripts/sync-shared.mjs` 的 `MANIFEST`。

## 文档与验收

双语 README 成对维护（改一侧就同步另一侧，并用 `git hash-object` 重算 `README.i18n.yaml`
的 blob 哈希），locale 键中英成对。验收用一次性 `DSH_HOME` 起独立实例，检查：一条命令只多
一个 bundle 层、层内三行、侧边栏仍只有一个「远程」入口、Plugins 页 1 个 bundle + 3 行、
单独安装能力包的回归、与聚合包双装时只有一个活动实例。
