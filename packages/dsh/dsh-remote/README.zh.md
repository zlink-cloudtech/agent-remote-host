# dsh-remote · 一次安装远程壳与其全部能力

[English](README.md) | 中文

<p align="center">
  <img src="https://img.shields.io/npm/v/@zlink-cloudtech/dsh-remote?style=flat-square" alt="Version">
  &nbsp;
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.2.3--alpha.3-4c6ef5?style=flat-square&amp;labelColor=454a54" alt="DSH">
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
</p>

远程能力家族的分发聚合包。它自身没有任何运行时逻辑——一个 patch 文件加三个依赖——存在的
意义是让整个家族用一条命令装完，而不是三条：

| 包 | 提供什么 |
| --- | --- |
| [`@zlink-cloudtech/dsh-remote-panel`](../dsh-remote-panel) | 远程壳：唯一侧边栏入口与 `SSH \| K8s` 一级标签栏 |
| [`@zlink-cloudtech/dsh-ssh`](../dsh-ssh) | SSH：主机存储、连接池、Web 终端、SFTP、端口转发、`ssh_*` 工具 |
| [`@zlink-cloudtech/dsh-kube`](../dsh-kube) | Kubernetes：kubeconfig context 登记与切换、`kube_list_contexts` |

## 安装

本地 `link:` 安装前必须先准备好仓库——`link:` 只建符号链接，不会代装被链接包自己的依赖：

```sh
pnpm install && pnpm -r build
dsh plugin --profile web add link:$(pwd)/packages/dsh/dsh-remote
```

然后重启 `dsh web`：侧边栏是统一的「远程」入口，一级标签为 `SSH` 与 `K8s`。卸载时三行与
入口一起撤走：

```sh
dsh plugin --profile web remove @zlink-cloudtech/dsh-remote
```

## 它插入的行

| row id | 包 |
| --- | --- |
| `remote-shell` | `@zlink-cloudtech/dsh-remote-panel` |
| `remote-ssh` | `@zlink-cloudtech/dsh-ssh` |
| `remote-kube` | `@zlink-cloudtech/dsh-kube` |

这些 id 是稳定契约（用户 profile patch 按 id 定位行），且刻意加了命名空间：各能力包单独安装
时插入的是它自己的 row id（`remote-panel`、`ssh`、`kube`）。

## 单独安装仍然可用，而且可以与聚合包共存

三个能力包依旧可以各自独立安装。聚合包与某个能力包的单装可以同时存在：聚合行与单装行 id
不同，共享的单实例守卫（`mountOnce`）保证每个包只有一个活动实例，因此路由、工具、settings
命名空间与系统提示词段都不会注册两遍。

两点后果：

- 同一个包名按 `dsh.profile.bundles` 顺序绑定到第一个插入并声明它的 bundle，所以两行加载的是
  该 bundle 的那份拷贝；两种安装都不坏，只是 Plugins 页会同时出现两个 bundle 的行。
- 卸掉任一 bundle，另一个照常工作，排队的 mount 会在持有者释放后接手，不需要重启。

## 它不做什么

- 没有 host 半区（`export {}`）、没有 client 半区（无 `dsh.client`）、没有配置 schema、也不
  持有侧边栏入口：入口归壳，逻辑归各能力包。
- 没有自己的版本：与仓库内所有包一样取根目录 `VERSION`，由 `pnpm version:check` 校验、
  `pnpm version:release` 递增。

## 已知限制

- `link:` 安装要求 checkout 先 `pnpm install && pnpm -r build`；聚合包从自己的目录解析三个
  能力包。
- registry 分发需要先发布三个能力包；`workspace:^` 区间由 `pnpm publish` 改写。
- 三行作为一个 bundle 层插入；想改单个能力行的 profile patch 要写聚合 id（`remote-ssh`），
  而不是单装 id（`ssh`）。

## License

MIT
