# @zlink-cloudtech/remote-core

English | [中文](README.zh.md)

Domain-free plumbing shared by the remote-host cores and apps. No dependencies; it never chooses a data
directory or reads environment variables.

| Export | What it does |
| --- | --- |
| `writePrivateFileAtomic(path, text)` | Creates a missing parent directory with mode 0700, writes a sibling temp file with mode 0600 and renames it over `path`. On failure the temp file is removed, the error is rethrown and the old file is untouched |
| `expandHome(path, home?)` | Expands a leading `~`, `~/` or `~\` against `home` (default: the current user's home); `~user` and other paths are returned unchanged |

## License

MIT
