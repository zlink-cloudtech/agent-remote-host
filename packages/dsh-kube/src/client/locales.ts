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
  'activation.bar.active': '终端激活：{cluster}（DSH agent 的 shell 立即可用）',
  'activation.bar.drift': '终端激活异常（{reason}）。',
  'activation.inactive': '未激活',
  'activation.badge.active': '已激活',
  'activation.driftShort': '激活异常',
  'activation.activate': '激活到终端',
  'activation.deactivate': '停用终端激活',
  'activation.applyHint': '该集群尚未激活到终端；先激活才能切换 context。',
  'activation.title': '激活「{name}」到终端',
  'activation.files': '将导出的 KUBECONFIG',
  'activation.export': 'KUBECONFIG',
  'activation.immediateHint': '激活后立即生效：本会话的 DSH agent shell、新开的 DSH 终端会继承 KUBECONFIG；已装终端钩子的 shell 在下一个提示符更新。',
  'activation.hostEnvOff': '宿主环境导出已关闭（exportToHost=false）：激活只写状态文件，DSH agent 的 shell 不会自动拿到 KUBECONFIG。',
  'activation.confirmActivate': '激活',
  'activation.success': '已激活到终端；DSH agent 的下一次 shell 调用即可使用该 KUBECONFIG。',
  'activation.deactivateConfirm': '停用终端激活？会清除宿主环境的 KUBECONFIG 与状态文件（旧版 export 块若存在也会移除）；终端钩子保留。',
  'activation.deactivated': '已停用终端激活。',
  'activation.staleFile': '激活状态已被外部修改，已刷新，请重试。',
  'activation.reactivate': '重新激活',
  'activation.existingActive': '当前已激活「{name}」；激活本集群会替换它。',
  'activation.drift.files-changed': '登记的 kubeconfig 文件列表已变化',
  'activation.drift.cluster-missing': '激活的集群已不在登记列表',
  // terminal hook
  'hook.install': '安装终端钩子',
  'hook.uninstall': '卸载终端钩子',
  'hook.confirmInstall': '确认安装',
  'hook.confirmUninstall': '确认卸载',
  'hook.title.install': '安装终端钩子',
  'hook.title.uninstall': '卸载终端钩子',
  'hook.state.installed': '终端钩子：已安装 → {path}',
  'hook.state.missing': '终端钩子：未安装（目标 {path}）',
  'hook.state.outdated': '终端钩子：需要更新 → {path}',
  'hook.state.ambiguous': '终端钩子：状态异常 → {path}',
  'hook.state.unsupported': '终端钩子：当前平台不支持',
  'hook.path': '钩子文件',
  'hook.shell': 'Shell',
  'hook.willCreate': '文件不存在，将新建（0644）',
  'hook.existingKubeconfig': '该文件第 {line} 行已有 KUBECONFIG 设置；钩子块在文件末尾，值变化时会覆盖它。',
  'hook.preview': '将写入的块',
  'hook.installHint': '一次性写入；之后激活/停用不再改动此文件。钩子只读取状态文件（纯文本），不执行其中的内容。',
  'hook.uninstallHint': '将从 {path} 移除 dsh-kube 钩子块，其余内容不变；写入前会备份。',
  'hook.installed': '已安装终端钩子。',
  'hook.uninstalled': '已卸载终端钩子。',
  'hook.stale': '钩子文件已被外部修改，已刷新，请重试。',
  'hook.ambiguousHint': '钩子块不完整或重复，请手工修复后再安装。',
  'hook.existingLegacy': '将同时移除旧的 export 块：{path}',
  'legacy.hint': '检测到旧版 export 块（{path}），建议迁移到终端钩子。',
  'legacy.migrate': '迁移旧激活块',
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
  'activation.bar.active': 'Terminal activation: {cluster} (available to DSH agent shells immediately)',
  'activation.bar.drift': 'The terminal activation is not effective ({reason}).',
  'activation.inactive': 'Not activated',
  'activation.badge.active': 'Activated',
  'activation.driftShort': 'Activation drift',
  'activation.activate': 'Activate in terminal',
  'activation.deactivate': 'Deactivate terminal',
  'activation.applyHint': 'This cluster is not activated in the terminal; activate it before switching contexts.',
  'activation.title': 'Activate "{name}" in the terminal',
  'activation.files': 'KUBECONFIG to export',
  'activation.export': 'KUBECONFIG',
  'activation.immediateHint': 'Takes effect immediately: the DSH agent shell and new DSH terminals inherit KUBECONFIG; shells with the terminal hook update at the next prompt.',
  'activation.hostEnvOff': 'Host environment export is off (exportToHost=false): activation only writes the state file, so DSH agent shells will not get KUBECONFIG automatically.',
  'activation.confirmActivate': 'Activate',
  'activation.success': 'Activated in the terminal; the next DSH agent shell call uses this KUBECONFIG.',
  'activation.deactivateConfirm': 'Deactivate the terminal? The Host KUBECONFIG and state file are cleared (a legacy export block is removed too); the terminal hook stays.',
  'activation.deactivated': 'Terminal activation removed.',
  'activation.staleFile': 'The activation state changed outside the panel; refreshed, please retry.',
  'activation.reactivate': 'Reactivate',
  'activation.existingActive': '"{name}" is already activated; activating this cluster replaces it.',
  'activation.drift.files-changed': 'the registered kubeconfig file list changed',
  'activation.drift.cluster-missing': 'the activated cluster is no longer registered',
  // terminal hook
  'hook.install': 'Install terminal hook',
  'hook.uninstall': 'Remove terminal hook',
  'hook.confirmInstall': 'Install',
  'hook.confirmUninstall': 'Remove',
  'hook.title.install': 'Install terminal hook',
  'hook.title.uninstall': 'Remove terminal hook',
  'hook.state.installed': 'Terminal hook: installed → {path}',
  'hook.state.missing': 'Terminal hook: not installed (target {path})',
  'hook.state.outdated': 'Terminal hook: needs an update → {path}',
  'hook.state.ambiguous': 'Terminal hook: unexpected state → {path}',
  'hook.state.unsupported': 'Terminal hook: not supported on this platform',
  'hook.path': 'Hook file',
  'hook.shell': 'Shell',
  'hook.willCreate': 'File does not exist; it will be created (0644)',
  'hook.existingKubeconfig': 'Line {line} already sets KUBECONFIG; the hook block at EOF overrides it when the value changes.',
  'hook.preview': 'Block to write',
  'hook.installHint': 'Written once; activation and deactivation never touch this file again. The hook only reads the state file as plain text and never executes it.',
  'hook.uninstallHint': 'Removes the dsh-kube hook block from {path}; the rest stays unchanged and is backed up first.',
  'hook.installed': 'Terminal hook installed.',
  'hook.uninstalled': 'Terminal hook removed.',
  'hook.stale': 'The hook file changed outside the panel; refreshed, please retry.',
  'hook.ambiguousHint': 'The hook block is incomplete or duplicated; fix it by hand before installing.',
  'hook.existingLegacy': 'The old export block will also be removed: {path}',
  'legacy.hint': 'A legacy export block was found ({path}); migrate to the terminal hook.',
  'legacy.migrate': 'Migrate the old block',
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
