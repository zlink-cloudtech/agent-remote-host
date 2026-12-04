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
  'error.generic': '出错：{error}',
  'error.E_NO_KUBECONFIG': '没有可用的 kubeconfig：登记的路径都不存在或为空目录。',
  'error.E_KUBECONFIG_UNREADABLE': 'kubeconfig 无法解析，请检查文件内容。',
  'error.E_KUBECTL_NOT_FOUND': '未找到 kubectl。',
  'error.E_CONTEXT_NOT_FOUND': '目标 context 已不在合并视图里，请刷新。',
  'error.E_STALE_FILE': '文件已被外部修改，请刷新后重试。',
  'error.E_APPLY_FAILED': '写入失败，已尝试恢复备份。',
  'error.E_RESTORE_FAILED': '恢复备份失败，备份仍保留。',
  'error.E_LOCKED': '该集群正在执行另一次切换，请稍后重试。',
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
  'error.generic': 'Error: {error}',
  'error.E_NO_KUBECONFIG': 'No usable kubeconfig: every registered path is missing or an empty directory.',
  'error.E_KUBECONFIG_UNREADABLE': 'The kubeconfig could not be parsed; check the file content.',
  'error.E_KUBECTL_NOT_FOUND': 'kubectl was not found.',
  'error.E_CONTEXT_NOT_FOUND': 'The target context is no longer in the merged view; refresh and retry.',
  'error.E_STALE_FILE': 'The file changed outside the panel; refresh and retry.',
  'error.E_APPLY_FAILED': 'The write failed; the backup was restored.',
  'error.E_RESTORE_FAILED': 'Restoring the backup failed; the backup is kept.',
  'error.E_LOCKED': 'Another switch is running for this cluster; retry shortly.',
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
