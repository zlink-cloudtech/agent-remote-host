# @zlink-cloudtech/remote-core

[English](README.md) | 中文

remote-host 各 core 包与应用共用的、与领域无关的公共设施。没有依赖；从不自行选择数据目录，
也不读环境变量。

| 导出 | 作用 |
| --- | --- |
| `writePrivateFileAtomic(path, text)` | 父目录不存在时以 0700 创建，以 0600 写同目录临时文件再 rename 覆盖 `path`。失败时删除临时文件并抛出，旧文件不受影响 |
| `expandHome(path, home?)` | 把开头的 `~`、`~/` 或 `~\` 按 `home`（默认当前用户主目录）展开；`~user` 与其他路径原样返回 |

## 许可证

MIT
