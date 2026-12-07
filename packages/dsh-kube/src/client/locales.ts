/**
 * dsh-kube surface copy: zh is the key source, en mirrors every key.
 *
 * The panel, the dialogs and the API client all read their copy through
 * {@link tt}, which prefers the SDK translate seat wired by the browser
 * `apply()` and otherwise falls back to the document language.
 */
import type { KubeErrorCode } from '../protocol.ts'

export const zh = {
  'entry.label': 'K8s',
  'entry.tooltip': 'Kubernetes context 管理',
  'panel.title': 'Kubernetes',
  'panel.subtitle': '只看 kubeconfig：读取当前 context，切换时只改 current-context 一行。',
  // cluster list
  'clusters.add': '添加集群',
  'clusters.empty': '尚未登记集群。',
  'clusters.emptyHint': '点击「添加集群」，填写集群名称与 kubeconfig 路径。插件只登记路径，不复制文件、不连接集群。',
  'clusters.selectHint': '从左侧选择一个集群。',
  'clusters.current': '当前 {context}',
  'clusters.noCurrent': '未设置当前 context',
  'clusters.contextCount': '{count} 个 context',
  'clusters.status.ok': '文件正常',
  'clusters.status.error': '读取失败',
  'clusters.status.unknown': '尚未读取',
  // detail pane
  'detail.writeTarget': '生效文件',
  'detail.currentLabel': '当前 context',
  'detail.noCurrent': '未设置当前 context',
  'detail.refresh': '刷新',
  'detail.edit': '编辑',
  'detail.delete': '删除',
  'detail.deleteConfirm': '删除集群「{name}」？只删除登记项，不会改动任何 kubeconfig 文件。',
  'detail.loading': '正在读取 kubeconfig…',
  'detail.empty': '该集群没有可用的 context。',
  'detail.warnings': '{count} 条警告：{first}',
  'files.title': 'kubeconfig 文件',
  'files.count': '{count} 个文件',
  'files.path': '路径',
  'files.status': '状态',
  'files.ok': '正常',
  'files.missing': '缺失',
  'files.unreadable': '不可读',
  'files.emptyDir': '目录为空',
  'files.writeTarget': '生效文件',
  // context table
  'table.name': '名称',
  'table.cluster': 'cluster',
  'table.user': 'user',
  'table.namespace': 'namespace',
  'table.current': '当前',
  'table.selectHint': '选中一行后点击「应用到选中 context」。',
  // actions
  'actions.apply': '应用到选中 context',
  'actions.applyConfirm': '应用',
  'actions.restore': '撤销上次切换',
  'actions.restoreConfirm': '恢复',
  'actions.cancel': '取消',
  'actions.confirm': '确认',
  'actions.save': '保存',
  'actions.close': '关闭',
  // apply / restore dialog
  'apply.title': '切换 context',
  'apply.restoreTitle': '恢复 {at} 的 context',
  'apply.current': '当前',
  'apply.target': '目标',
  'apply.none': '（未设置）',
  'apply.targetMeta': 'cluster {cluster} · user {user}',
  'apply.writeTarget': '写入文件',
  'apply.preserveHint': '只替换 current-context 一行，其余内容不变；本次会先备份，写入后回读校验，失败自动回滚。',
  'apply.restoreHint': '将用备份覆盖生效文件，同样做回读校验；失败不会留下半写文件。',
  'apply.staleFile': '文件已被外部修改，已刷新，请重试。',
  'apply.success': '已切换到 {context}，可在终端执行 kubectl 验证。',
  'apply.restoreSuccess': '已恢复为 {context}。',
  // terminal activation
  'activation.bar.reading': '正在读取终端激活状态…',
  'activation.bar.inactive': '未激活任何集群：先激活一个集群，之后才能切换 context。',
  'activation.bar.active': '终端激活：{cluster} → {profile}',
  'activation.bar.manual': '终端激活：{cluster}（手动模式，插件未写文件）',
  'activation.bar.drift': '终端激活异常（{reason}）。',
  'activation.bar.unsupported': '当前平台没有可写的 shell profile；请在插件设置里配置 shellProfilePath，或使用手动激活。',
  'activation.inactive': '未激活',
  'activation.badge.active': '已激活',
  'activation.driftShort': '激活异常',
  'activation.activate': '激活到终端',
  'activation.deactivate': '停用终端激活',
  'activation.applyHint': '该集群尚未激活到终端；先激活才能切换 context。',
  'activation.title': '激活「{name}」到终端',
  'activation.profile': '终端配置文件',
  'activation.shell': 'Shell',
  'activation.files': '将导出的 KUBECONFIG',
  'activation.export': '写入命令',
  'activation.existingKubeconfig': '该文件第 {line} 行已有 KUBECONFIG 设置；激活块在文件末尾，会覆盖它，停用后恢复。',
  'activation.overrideHint': '激活会在文件末尾追加一个受管理的 export 块；停用时只移除该块，其余内容不变。写入前会备份。',
  'activation.newShellHint': '保存后需要新开终端或 source 该文件；已经打开的终端保持原 KUBECONFIG。激活后切换 context 会立即影响这些终端。',
  'activation.confirmProfile': '激活并写入终端配置',
  'activation.confirmManual': '仅标记为激活（我自行设置 KUBECONFIG）',
  'activation.manualHint': '手动模式不修改任何文件；请把上面的命令放进你的 shell 环境。',
  'activation.manualSuccess': '已标记为激活；请确认终端已按上面的值设置 KUBECONFIG。',
  'activation.success': '已激活到 {profile}；新开终端或 source 后生效。',
  'activation.deactivateConfirm': '停用终端激活？将从 {profile} 移除受管理的 KUBECONFIG 块，其余内容不变。',
  'activation.deactivated': '已停用终端激活。',
  'activation.staleFile': 'shell profile 已被外部修改，已刷新，请重试。',
  'activation.reactivate': '重新激活',
  'activation.cleanOrphan': '清理激活块',
  'activation.noProfile': '未找到可写的 shell profile；请在插件设置里配置 shellProfilePath。',
  'activation.existingActive': '当前已激活「{name}」；激活本集群会替换同一个 profile 里的块。',
  'activation.drift.missing-block': '终端配置里找不到激活块',
  'activation.drift.modified-block': '激活块被手工修改',
  'activation.drift.multiple-blocks': '终端配置里有多个激活块',
  'activation.drift.orphan-block': '终端配置里有未登记的激活块',
  'activation.drift.files-changed': '登记的 kubeconfig 文件列表已变化',
  'activation.drift.cluster-missing': '激活的集群已不在登记列表',
  'activation.drift.profile-changed': '终端配置文件设置已变化',
  'activation.drift.profile-missing': '终端配置文件不存在',
  'activation.drift.profile-unreadable': '终端配置文件无法读取',
  // cluster dialog
  'form.title.create': '添加集群',
  'form.title.edit': '编辑集群「{name}」',
  'form.name': '集群名称',
  'form.nameHint': '仅用于展示，库内唯一（忽略大小写），最多 64 个字符。',
  'form.paths': 'kubeconfig 路径',
  'form.pathsHint': '每行一条，1–8 条；支持 ~ 与目录；只登记路径，不复制或改写文件。',
  'form.description': '备注',
  'form.required': '请填写集群名称与至少一条 kubeconfig 路径。',
  'form.nameTooLong': '集群名称不能超过 64 个字符。',
  'form.tooManyPaths': '最多只能登记 8 条 kubeconfig 路径。',
  // status / errors
  'status.kubectlMissing': '未找到 kubectl：请在插件设置里配置 kubectlPath（默认 kubectl），然后刷新。',
  'status.loadFailed': '读取失败：{error}',
  'error.disabled': 'K8s 插件在宿主端未启用。请前往「设置 → Web 插件 → Kubernetes」打开 enabled 开关。',
  'error.hostStale': '宿主端缺少接口 {endpoint}：插件代码可能已更新，但 DSH 宿主进程没有重启。请重启 DSH Web 服务后重试（面板已经开始使用新版客户端）。',
  'error.generic': '出错：{error}',
  'error.E_NO_KUBECONFIG': '没有可用的 kubeconfig：登记的路径都不存在或为空目录。',
  'error.E_KUBECONFIG_UNREADABLE': 'kubeconfig 无法解析，请检查文件内容。',
  'error.E_KUBECTL_NOT_FOUND': '未找到 kubectl。',
  'error.E_CONTEXT_NOT_FOUND': '目标 context 已不在合并视图里，请刷新。',
  'error.E_STALE_FILE': '文件已被外部修改，请刷新后重试。',
  'error.E_APPLY_FAILED': '写入失败，已尝试恢复备份。',
  'error.E_RESTORE_FAILED': '恢复备份失败，备份仍保留。',
  'error.E_LOCKED': '该集群正在执行另一次切换，请稍后重试。',
  'error.E_CLUSTER_NOT_ACTIVE': '该集群尚未激活到终端；请先在面板激活。',
  'error.E_CLUSTER_ACTIVE': '该集群已激活到终端；请先停用再删除或修改 kubeconfig 路径。',
  'error.E_ACTIVATION_DRIFT': '终端激活状态不一致；请重新激活或停用后重试。',
  'error.E_ACTIVATION_FAILED': '终端激活写入未完成；请检查 profile 备份并重试。',
  'error.E_ACTIVE_PROFILE_CHANGED': '当前激活位于另一个 shell profile；请先停用。',
  'error.E_PROFILE_UNSUPPORTED': '当前平台或 shell 不支持自动写入终端配置。',
  'error.E_PROFILE_NOT_FOUND': '终端配置文件不存在；请创建它或修改 shellProfilePath。',
  'error.E_PROFILE_NOT_TEXT': '终端配置文件不是有效的 UTF-8 文本。',
  'error.E_PROFILE_TOO_LARGE': '终端配置文件超过 1 MiB。',
  'error.E_PROFILE_AMBIGUOUS': '终端配置文件里的 dsh-kube 块不唯一或不完整；请手工修复。',
  'error.E_PROFILE_UNREADABLE': '终端配置文件无法读取；请检查权限。',
  'error.E_PROFILE_WRITE_FAILED': '终端配置文件写入失败；请检查权限，备份仍保留。',
  'common.loading': '加载中…',
} as const

export const en: Record<keyof typeof zh, string> = {
  'entry.label': 'K8s',
  'entry.tooltip': 'Kubernetes context management',
  'panel.title': 'Kubernetes',
  'panel.subtitle': 'kubeconfig only: read the active context and switch it by rewriting the single current-context line.',
  'clusters.add': 'Add cluster',
  'clusters.empty': 'No clusters registered yet.',
  'clusters.emptyHint': 'Click "Add cluster" and enter a name plus kubeconfig paths. Paths are registered only — files are never copied and no cluster is contacted.',
  'clusters.selectHint': 'Select a cluster on the left.',
  'clusters.current': 'current {context}',
  'clusters.noCurrent': 'No current context',
  'clusters.contextCount': '{count} contexts',
  'clusters.status.ok': 'Files OK',
  'clusters.status.error': 'Read failed',
  'clusters.status.unknown': 'Not read yet',
  'detail.writeTarget': 'Write target',
  'detail.currentLabel': 'Current context',
  'detail.noCurrent': 'No current context',
  'detail.refresh': 'Refresh',
  'detail.edit': 'Edit',
  'detail.delete': 'Delete',
  'detail.deleteConfirm': 'Delete cluster "{name}"? Only the registration is removed; no kubeconfig file is touched.',
  'detail.loading': 'Reading kubeconfig…',
  'detail.empty': 'This cluster exposes no contexts.',
  'detail.warnings': '{count} warnings: {first}',
  'files.title': 'Kubeconfig files',
  'files.count': '{count} files',
  'files.path': 'Path',
  'files.status': 'Status',
  'files.ok': 'OK',
  'files.missing': 'Missing',
  'files.unreadable': 'Unreadable',
  'files.emptyDir': 'Empty directory',
  'files.writeTarget': 'Write target',
  'table.name': 'Name',
  'table.cluster': 'cluster',
  'table.user': 'user',
  'table.namespace': 'namespace',
  'table.current': 'current',
  'table.selectHint': 'Select a row, then click "Apply to selected context".',
  'actions.apply': 'Apply to selected context',
  'actions.applyConfirm': 'Apply',
  'actions.restore': 'Undo last switch',
  'actions.restoreConfirm': 'Restore',
  'actions.cancel': 'Cancel',
  'actions.confirm': 'Confirm',
  'actions.save': 'Save',
  'actions.close': 'Close',
  'apply.title': 'Switch context',
  'apply.restoreTitle': 'Restore the context of {at}',
  'apply.current': 'Current',
  'apply.target': 'Target',
  'apply.none': '(unset)',
  'apply.targetMeta': 'cluster {cluster} · user {user}',
  'apply.writeTarget': 'Write target',
  'apply.preserveHint': 'Only the current-context line is replaced; the rest of the file stays byte-identical. A backup is taken first, the result is read back, and a failure rolls the backup in.',
  'apply.restoreHint': 'The backup overwrites the write target and is read back; a failure never leaves a half-written file.',
  'apply.staleFile': 'The file changed outside the panel; it was refreshed, please retry.',
  'apply.success': 'Switched to {context}; run kubectl in your terminal to verify.',
  'apply.restoreSuccess': 'Restored {context}.',
  // terminal activation
  'activation.bar.reading': 'Reading the terminal activation…',
  'activation.bar.inactive': 'No cluster is activated: activate one before switching contexts.',
  'activation.bar.active': 'Terminal activation: {cluster} → {profile}',
  'activation.bar.manual': 'Terminal activation: {cluster} (manual mode; no file written)',
  'activation.bar.drift': 'The terminal activation is not effective ({reason}).',
  'activation.bar.unsupported': 'No writable shell profile is available; set shellProfilePath or use manual activation.',
  'activation.inactive': 'Not activated',
  'activation.badge.active': 'Activated',
  'activation.driftShort': 'Activation drift',
  'activation.activate': 'Activate in terminal',
  'activation.deactivate': 'Deactivate terminal',
  'activation.applyHint': 'This cluster is not activated in the terminal; activate it before switching contexts.',
  'activation.title': 'Activate "{name}" in the terminal',
  'activation.profile': 'Shell profile',
  'activation.shell': 'Shell',
  'activation.files': 'KUBECONFIG to export',
  'activation.export': 'Command',
  'activation.existingKubeconfig': 'Line {line} already sets KUBECONFIG; the block at EOF overrides it and deactivation restores it.',
  'activation.overrideHint': 'Activation appends one managed export block at EOF; deactivation removes only that block. The profile is backed up first.',
  'activation.newShellHint': 'Open a new terminal or source the file after saving; already-open terminals keep their KUBECONFIG. Context switches after activation affect them immediately.',
  'activation.confirmProfile': 'Activate and write the profile',
  'activation.confirmManual': 'Mark as activated (I set KUBECONFIG myself)',
  'activation.manualHint': 'Manual mode writes no file; put the command above into your shell environment.',
  'activation.manualSuccess': 'Marked as activated; make sure your terminal sets KUBECONFIG to the value above.',
  'activation.success': 'Activated in {profile}; open a new terminal or source it to apply.',
  'activation.deactivateConfirm': 'Deactivate the terminal? The managed KUBECONFIG block will be removed from {profile}; the rest stays unchanged.',
  'activation.deactivated': 'Terminal activation removed.',
  'activation.staleFile': 'The shell profile changed outside the panel; refreshed, please retry.',
  'activation.reactivate': 'Reactivate',
  'activation.cleanOrphan': 'Clean the block',
  'activation.noProfile': 'No writable shell profile was found; set shellProfilePath in the plugin settings.',
  'activation.existingActive': '"{name}" is already activated; activating this cluster replaces the block in the same profile.',
  'activation.drift.missing-block': 'the managed block is missing',
  'activation.drift.modified-block': 'the managed block was edited by hand',
  'activation.drift.multiple-blocks': 'the profile contains more than one block',
  'activation.drift.orphan-block': 'the profile contains an unregistered block',
  'activation.drift.files-changed': 'the registered kubeconfig file list changed',
  'activation.drift.cluster-missing': 'the activated cluster is no longer registered',
  'activation.drift.profile-changed': 'the configured shell profile changed',
  'activation.drift.profile-missing': 'the shell profile is missing',
  'activation.drift.profile-unreadable': 'the shell profile cannot be read',
  'form.title.create': 'Add cluster',
  'form.title.edit': 'Edit cluster "{name}"',
  'form.name': 'Cluster name',
  'form.nameHint': 'Display only, unique in the store (case-insensitive), at most 64 characters.',
  'form.paths': 'kubeconfig paths',
  'form.pathsHint': 'One per line, 1–8 entries; ~ and directories are supported; paths are registered only — files are never copied or rewritten.',
  'form.description': 'Description',
  'form.required': 'Enter a cluster name and at least one kubeconfig path.',
  'form.nameTooLong': 'The cluster name must be 64 characters or fewer.',
  'form.tooManyPaths': 'At most 8 kubeconfig paths can be registered.',
  'status.kubectlMissing': 'kubectl was not found: set kubectlPath in the plugin settings (defaults to kubectl), then refresh.',
  'status.loadFailed': 'Load failed: {error}',
  'error.disabled': 'The K8s plugin is disabled on the host. Please enable it in Settings → Web Plugins → Kubernetes.',
  'error.hostStale': 'The host half does not serve {endpoint}: the plugin was probably rebuilt without restarting the DSH host process. Restart the DSH web service and retry (this browser bundle is already the new one).',
  'error.generic': 'Error: {error}',
  'error.E_NO_KUBECONFIG': 'No usable kubeconfig: every registered path is missing or an empty directory.',
  'error.E_KUBECONFIG_UNREADABLE': 'The kubeconfig could not be parsed; check the file content.',
  'error.E_KUBECTL_NOT_FOUND': 'kubectl was not found.',
  'error.E_CONTEXT_NOT_FOUND': 'The target context is no longer in the merged view; refresh and retry.',
  'error.E_STALE_FILE': 'The file changed outside the panel; refresh and retry.',
  'error.E_APPLY_FAILED': 'The write failed; the backup was restored.',
  'error.E_RESTORE_FAILED': 'Restoring the backup failed; the backup is kept.',
  'error.E_LOCKED': 'Another switch is running for this cluster; retry shortly.',
  'error.E_CLUSTER_NOT_ACTIVE': 'This cluster is not activated in the terminal; activate it in the panel first.',
  'error.E_CLUSTER_ACTIVE': 'This cluster is activated; deactivate it before removing or changing its kubeconfig paths.',
  'error.E_ACTIVATION_DRIFT': 'The terminal activation is inconsistent; reactivate or deactivate and retry.',
  'error.E_ACTIVATION_FAILED': 'The terminal activation did not complete; check the profile backup and retry.',
  'error.E_ACTIVE_PROFILE_CHANGED': 'The current activation lives in another shell profile; deactivate it first.',
  'error.E_PROFILE_UNSUPPORTED': 'This platform or shell cannot write a terminal profile automatically.',
  'error.E_PROFILE_NOT_FOUND': 'The shell profile does not exist; create it or change shellProfilePath.',
  'error.E_PROFILE_NOT_TEXT': 'The shell profile is not valid UTF-8 text.',
  'error.E_PROFILE_TOO_LARGE': 'The shell profile is larger than 1 MiB.',
  'error.E_PROFILE_AMBIGUOUS': 'The dsh-kube block in the profile is missing or duplicated; fix it by hand.',
  'error.E_PROFILE_UNREADABLE': 'The shell profile cannot be read; check its permissions.',
  'error.E_PROFILE_WRITE_FAILED': 'Writing the shell profile failed; check its permissions; the backup is kept.',
  'common.loading': 'Loading…',
}

/** Locale key union. */
export type KubeKey = keyof typeof zh

/** Template values accepted by the interpolator. */
export type TranslateValues = Record<string, string | number>

/** Tiny interpolation: {name} -> value. */
export function t(dictionary: Record<string, string>, key: string, values?: TranslateValues): string {
  let text = dictionary[key] ?? key
  if (values !== undefined) {
    for (const [name, value] of Object.entries(values)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

/** Active dictionary, picked by the document language at call time. */
export function dictionary(): Record<string, string> {
  // Chinese keeps the Chinese table; every other UI language falls back to English.
  const lang = (typeof document !== 'undefined' && document.documentElement.lang !== '' ? document.documentElement.lang : 'zh').toLowerCase()
  return lang.startsWith('zh') ? { ...zh } : { ...en }
}

/**
 * SDK translate seat wired by the browser apply() once ctx.locale is bound:
 * it reads the ACTIVE locale at call time, so the sidebar label and the panel
 * follow a runtime language switch. Without it the document-language pick
 * above stays as the fallback.
 */
let runtimeT: ((key: KubeKey, values?: TranslateValues) => string) | undefined

/** Wire the SDK translate seat; pass undefined to restore the document-language pick. */
export function setRuntimeTranslate(seat: ((key: KubeKey, values?: TranslateValues) => string) | undefined): void {
  runtimeT = seat
}

/** Translate a key with optional {name} template params (current language). */
export function tt(key: KubeKey, values?: TranslateValues): string {
  if (runtimeT !== undefined) return runtimeT(key, values)
  return t(dictionary(), key, values)
}

/** Human-readable error text from an unknown thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/** Friendly copy for a stable wire error code, when this package has one. */
const ERROR_KEYS: Partial<Record<KubeErrorCode, KubeKey>> = {
  E_NO_KUBECONFIG: 'error.E_NO_KUBECONFIG',
  E_KUBECONFIG_UNREADABLE: 'error.E_KUBECONFIG_UNREADABLE',
  E_KUBECTL_NOT_FOUND: 'error.E_KUBECTL_NOT_FOUND',
  E_CONTEXT_NOT_FOUND: 'error.E_CONTEXT_NOT_FOUND',
  E_STALE_FILE: 'error.E_STALE_FILE',
  E_APPLY_FAILED: 'error.E_APPLY_FAILED',
  E_RESTORE_FAILED: 'error.E_RESTORE_FAILED',
  E_LOCKED: 'error.E_LOCKED',
}

/**
 * The localized explanation of a wire error code.
 * @param code - the code a failed route returned, when it returned one.
 * @returns the copy for that code, or undefined when this package has none.
 */
export function codeMessage(code: KubeErrorCode | undefined): string | undefined {
  const key = code === undefined ? undefined : ERROR_KEYS[code]
  return key === undefined ? undefined : tt(key)
}
