# dsh-ssh 设计：新增主机时「复制自」已有主机

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #5，分支 `feat/host-copy-from`）；验收记录见 PRD §6 |
| 日期 | 2026-12-14 |
| 需求 | [2026-12-14-prd-host-copy-from.md](./2026-12-14-prd-host-copy-from.md) |
| 范围 | `HostFormDialog` 新增模式下拉取主机列表并套用非机密字段；locale / README / AGENTS 同步 |
| 不做 | 服务端 `from` 克隆、凭据复制、编辑模式套用（见 PRD 非目标） |

## 1. 决策记录

### D-1 纯浏览器侧预填，不改协议 / store / 路由

`SshPanelHostSummary` 已下发新增表单需要的全部非机密字段（host、port、user、auth、keyPath、
proxyJump、proxyCommand、forwardAgent、description、environment、tags、location）。
「方便填写」是浏览器侧的交互问题，由 `HostFormDialog` 在新增模式下拉一次 `listHosts()` 并套用即可，
不需要新接口、新持久字段，也不会产生「复制出来的是另一份配置」的真相分裂。
被否：`POST /hosts` 增加 `from: alias` 由宿主克隆整条记录。它必然要复制凭据，属于一次静默的
宿主侧秘密复制；删除 / 轮换来源凭据时副本不会跟随，用户也无法从界面看出哪些字段来自哪里。

### D-2 只复制可下发的非机密字段，并明说凭据不会被复制

密码与密钥口令从不回读浏览器；Agent 路径也不在浏览器投影里（`summarizePanel` 只额外带 `keyPath`）。
因此选择器只套用它真正拿得到的字段，并在提示文案里写清楚：密码 / 密钥口令 / Agent 路径需重新确认。
密钥认证的私钥路径会复制（这正是同一把密钥多台机器的主要便利点）；密码认证只复制认证方式，
保存前仍会被既有的「密码必填」校验拦住。
被否：为了复制 agent 路径而把 `agentPath` 加进浏览器投影。它会改变现有编辑表单对 agent 路径的
呈现与提交语义（编辑时路径将首次可见），超出本需求范围；需要时另开需求定义「编辑保留旧 agent 路径」。

### D-3 复制不自动应用受管密钥

受管密钥的纪律是「自动匹配只改变显示，只有用户显式选择才重新应用受管口令」。若复制私钥路径后
让既有匹配逻辑选中受管密钥，新建主机保存时会把受管口令静默应用到一台新主机上。因此套用时
把 `managedKeyId` 清空并置 `keySelectionTouched`，路径按自定义路径呈现；用户想用受管口令时
在受管密钥下拉框里显式选择即可。

### D-4 只在新增模式出现

编辑语义里「留空即保留旧凭据」与「套用另一台的字段」互相纠缠：被套用字段的保存、未套用字段的
保留、凭据是否跟随来源，都需要新的交互定义。本需求只解决新增时的重复填写，编辑模式完全不出现
选择器，行为零变化。

### D-5 来源列表独立拉取，不受主机页搜索过滤影响

`HostsTab` 自己的 `hosts` 状态是带搜索词的列表；搜索时把该列表传给弹窗会让「复制自」缺项。
弹窗在新增模式下自行 `api.listHosts()`（无 query），失败时降级为不可用并显示错误，不影响手填与保存。

### D-6 「选择」是一次显式套用，重复选择按新来源覆盖

不引入「脏字段跟踪」：来源只是模板，套用即覆盖它负责的字段；别名永远是用户的输入，不填、不改。
重复选择另一台来源会再次覆盖同一组字段，符合「换个模板重来」的直觉，也避免维护两套合并规则。

## 2. 行为规格

新增模式（`editing == null`）的弹窗顶部渲染：

- 标签「复制自」，下拉框（`aria-label` 同标签）：
  - 首项「不复制，手动填写」（值 `''`，默认选中）；
  - 每台已配置主机一项，文案 `alias — user@host:port`；
  - 列表加载前 / 无主机 / 加载失败时禁用。
- 提示行按状态切换：
  - 默认：说明会套用地址、端口、认证、私钥路径、代理、标签等，并说明凭据不会回读；
  - 已选：说明已套用哪台，并重申密码 / 口令 / Agent 路径不会回读；
  - 无主机：提示先手动填写或从 `~/.ssh/config` 导入；
  - 加载失败：显示错误，说明仍可手动填写。

选择来源后写入表单的字段：host、port（字符串）、user、authKind、keyPath（仅 key 认证）、
proxyJump（逗号拼接）、proxyCommand、forwardAgent、environment、tags（逗号拼接）、location、
description；`managedKeyId` 清空、`keySelectionTouched` 置真；`alias`、`password`、`passphrase`、
`agentPath` 保持用户当前值（新建时为空）。

## 3. 实施步骤

1. `HostFormDialog.tsx`：新增模式下拉取来源列表、渲染选择器与提示、实现 `applySource()`。
2. `locales.ts`：新增 zh / en 各 5 个键（`form.copyFrom`、`.none`、`.hint`、`.filled`、`.empty`、`.error`）。
3. 测试 `tests/host-form-dialog.test.tsx`：来源列表渲染、套用字段与保存 payload、密码不复制、
   受管密钥不自动应用、编辑模式无选择器、列表失败降级。
4. 文档：README / README.zh.md 能力与安全模型一句、`packages/dsh-ssh/AGENTS.md` 安全模型一句、
   重算 `README.i18n.yaml` 两侧 blob 哈希。

## 4. 风险与回滚

- 行为只影响新增弹窗，编辑与 API 不变；回滚即回退该提交。
- 测试环境里 `api.listHosts` 是 mock：对既有用例（编辑模式）不产生额外请求。
- 不触碰凭据文件、连接池与路由，没有数据迁移。

## 5. 验收对照

| AE | 落点 |
| --- | --- |
| AE-1 | 选择器 + 选项渲染测试（新增）；编辑模式无选择器测试 |
| AE-2 | 套用字段测试逐项断言表单值；保存 payload 断言 |
| AE-3 | 密码认证来源 + 空密码保存被 `form.required`/`form.passwordRequired` 拦住 |
| AE-4 | 受管密钥不自动应用的测试（`managedKeyId` 不出现、`auth.passphrase` 为 undefined） |
| AE-5 | `listHosts` reject 时选择器禁用、错误提示、仍可保存 |
