# AGENTS.md — remote-core

与领域、宿主都无关的公共设施，供 core 包与应用共用。

- 当前只有两项：`writePrivateFileAtomic`（缺失目录建 0700、文件 0600、同目录 tmp + rename，
  失败删 tmp 并抛出、旧文件不动）与 `expandHome`（只展开 `~` / `~/` / `~\`，`~user` 原样返回）。
- 不依赖任何包（含 `@deepseek-ai/*` 与其它 core）；不读环境变量、不选数据目录，路径一律由调用方给。
- 新增前先有两个真实消费方；只有某一个能力用得到的逻辑放该能力的 core，只有 DSH 插件用得到的
  放 `shared/`。改行为等于同时改 ssh-core、kube-core 与各应用的落盘方式，同批跑全仓测试。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/remote-core test
pnpm --filter @zlink-cloudtech/remote-core typecheck
pnpm check:layers
```
