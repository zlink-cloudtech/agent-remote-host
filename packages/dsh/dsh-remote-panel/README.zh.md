# dsh-remote-panel · DeepSeek Harness (DSH) 远程能力统一入口

[English](README.md) | 中文

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote-panel?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

DSH Web GUI 的远程能力**壳**：一个侧边栏入口（「远程」）+ 一级标签栏，各能力插件把自己的页面
贡献进来。`dsh-ssh` 贡献 `SSH`，`dsh-kube` 贡献 `K8s`。壳本身没有 Host 逻辑——它只负责导航，
不负责能力。

## 能力如何贡献

壳发布客户端 cordis 服务 `remoteShell`（`DSH_REMOTE_SHELL_API_VERSION = 1`）：

```ts
ctx.inject(['remoteShell'], scope => {
  const dispose = scope.remoteShell.register({
    id: 'kube',
    order: 20,
    label: () => tt('entry.label'),
    component: () => <KubePanel />,
  })
  scope.effect(() => () => { dispose() }, 'dsh-kube: remote shell tab')
})
```

两半区都从浏览器模块表取同一个 React，因此页面可以跨 bundle 传入，不需要第二份 React。契约源在
`shared/client/remote-panel-contract.ts`，由脚本生成三份副本——能力包之间不互相 import 源码。

标签按 `order` 排序，同 `id` 的第二次注册覆盖第一次。释放贡献会移除对应标签；若它正在前台，
壳会回退到第一个标签。

## 回退（能力包为何仍可独立安装）

能力包先注册自己的侧边栏入口，只有当 `remoteShell` 出现时才撤掉。因此单独安装 `dsh-ssh` 或
`dsh-kube` 仍然有一个可用的面板；装上壳之后两者合并为同一个入口；卸载壳会恢复各自原来的入口。

## 行为

- 一个侧边栏入口，order 40，标签「远程」。
- 页头包含面板标题与「返回会话」。
- 一级标签栏（`role="tablist"`、`data-dsh-part="kind-tab-bar"`），标签文案每次渲染时解析，
  切换语言无需重挂载。
- 当前标签与面板开关存在壳的 controller 里：切到别的侧边栏页面再回来，仍在原来的标签。
- 未安装任何能力时显示空态；注册失败只记录日志，绝不抛出。

## 安装

属于远程能力家族。推荐安装聚合包，一次装上本壳与两个能力；也可以单独安装本包：

```sh
### 聚合包（推荐）：壳 + SSH + K8s 一次装齐
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote

### 只装本包
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote-panel
```

两种安装可以共存：聚合包插入带命名空间的 row id（`remote-*`），单实例守卫保证每个包只挂
一份。

## 开发

```sh
pnpm --filter @zlink-cloudtech/dsh-remote-panel test
pnpm --filter @zlink-cloudtech/dsh-remote-panel typecheck
pnpm --filter @zlink-cloudtech/dsh-remote-panel build
```
