# AGENTS.md — ssh-core

SSH 领域引擎：主机存储、ssh2 连接池（ProxyJump / ProxyCommand / agent 转发）、exec、PTY、
SFTP、本地端口转发、集群执行。DSH 插件 `dsh-ssh` 与 CLI `remote-host` 都建在它之上。

## 边界

- 不依赖 `@deepseek-ai/*`、不依赖 kube-core 或任何应用；只依赖 `remote-core` 与 `ssh2`。
- `HostStore(path)` 的路径必填，由应用决定（插件：`$DSH_HOME/dsh-ssh.json`；CLI：
  `<data dir>/ssh.json`）。core 不读 `DSH_HOME`，也不读应用专属的环境变量。
- 不碰 HTTP、WebSocket、React 与 Agent 工具；Web 终端会话表（`ws`）留在插件。
- 导出面：`.`（`SshEngine`、`HostStore`、校验与规范化函数、类型）与 `./protocol`（纯类型，
  无运行时代码，供插件 client 半区 `import type`）。新增导出先确认两个应用都需要。

## 不变量（应用继承这些规则）

- 存储文件目录 0700、文件 0600、原子写；密码与口令按 ssh-skill 信任模型明文保存，不加密、
  不写进日志与错误信息。损坏的存储改名为 `.corrupt-<ts>` 留待手工恢复，绝不被下一次保存覆盖。
- `SshHostSummary` 是对外投影：不含密码、口令、私钥路径、agent 路径；`proxyCommand` 原文
  由各应用在对 Agent / 服务面 / CLI JSON 输出时投影掉。给投影加字段先确认不是机密。
- 删除主机或改连接型字段后调用 `dropAlias`：关闭池化连接与隧道，绝不复用旧凭据的连接。
- 隧道只监听 `127.0.0.1`；agent 转发解析不出端点就报错，不静默降级。
- 断线重连最多 3 次，可能重放非幂等命令；exec 输出原样返回。

## 测试

- `tests/helpers/ssh-server.ts`（内嵌 ssh2 Server）与 `tests/helpers/sshd.ts`（真实 `/usr/sbin/sshd`）
  是跨包夹具：插件与 CLI 的测试从 `tests/` 相对引用它们，改签名同批改调用方。
- 真实 sshd 用例在 DSH 沙箱内会因 `sandbox_init` 被拒而失败，需宿主完整权限运行。

## 提交前检查

```sh
pnpm --filter @zlink-cloudtech/ssh-core test
pnpm --filter @zlink-cloudtech/ssh-core typecheck
pnpm --filter @zlink-cloudtech/dsh-ssh test
pnpm --filter @zlink-cloudtech/remote-host test
pnpm check:layers
```
