# AGENTS.md — dsh-remote-panel

远程能力的 **UI 壳**：一个侧边栏入口（`remote`）+ 一级标签栏（SSH | K8s）。它只负责导航，
不实现任何远端能力，也不依赖任何能力包。

## 边界

- **零能力依赖**：本包不 import `dsh-ssh` / `dsh-kube` 或任何其它能力包；能力通过客户端
  cordis 服务 `remoteShell` 把自己的页面贡献进来。
- **契约只有一份源**：`shared/client/remote-panel-contract.ts`，由 `scripts/sync-shared.mjs`
  生成到壳与各能力包的 `src/client/contract.ts`（生成副本不入库，build / typecheck / test
  前自动重建）。改契约只改 `shared/`，再重跑 `pnpm build`，不要手改或提交副本。
- **不接管中栏 DOM**：行与页面都走官方槽位 `sidebar.panellist` 与 keyed `main`（id/key 均为
  `remote`），行盒、标签、高亮、折叠轨道归 shell。
- **失败只降级**：注册或渲染失败记 `console.warn`，绝不 throw 拖垮 GUI 启动。

## 贡献语义

- `register(tab)` 按 `order` 升序插入；同 `id` 覆盖旧项；返回 disposer。
- 释放正在前台的贡献时回退到第一个可用标签；没有标签时显示空态。
- 标签文案是函数，每次渲染重新解析，切换语言不需要重挂载。
- 壳卸载会撤走 `remoteShell` 服务，能力的 inject 作用域随之释放，它们各自恢复自己的入口。

## 能力包的义务（跨包约定）

能力包**先**注册自己的侧边栏入口，**再** `ctx.inject(['remoteShell'], ...)`：服务出现时撤下
自身入口并登记贡献，服务消失时恢复自身入口。这样单装能力包仍然可用，装上壳后自动合并。
壳不得反向探测或修改能力包。

## 面板状态

- `activeKind`、`panelOpen` 存在 `src/client/controller.ts`：布局只在面板选中时挂载页面，
  组件本地状态会在切面板时丢失。
- 一级标签栏使用 `data-dsh-part="kind-tab-bar"`，与能力页自己的 `data-dsh-part="tab-bar"` 区分；
  容器带 `data-dsh-remote-view` / `data-dsh-plugin="remote"`。
- locale 命名空间 `dsh-remote-panel`，`zh` 与 `en` 键集合必须一致。

## 测试

- 槽位注册用真实 `SlotCore`（参考 dsh-ssh 的 `native-panel-registry.spec.ts`）。
- 覆盖：行/页注册与释放、排序与同 id 覆盖、切换标签保留状态、空态、locale 键一致。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/dsh-remote-panel test
pnpm --filter @zlink-cloudtech/dsh-remote-panel typecheck
pnpm --filter @zlink-cloudtech/dsh-remote-panel build
```
