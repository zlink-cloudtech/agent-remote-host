/**
 * Remote shell surface copy: zh is the key source, en mirrors every key.
 *
 * The shell's own dictionary stays small on purpose: a capability contributes
 * both its tab label and its page, so every string inside a page belongs to
 * that package's own dictionary. The `kind.*` entries are the shell's fallback
 * names for a first-level tab whose contributed label cannot be resolved, so a
 * failing contribution degrades to a named tab instead of a blank one.
 */

export const zh = {
  'entry.label': '远程',
  'entry.tooltip': '远程运维：SSH 与 Kubernetes',
  'panel.title': '远程',
  'panel.backToConversation': '返回会话',
  'kind.ssh': 'SSH',
  'kind.kube': 'K8s',
  'empty.title': '还没有可用的远程页面',
  'empty.hint': '安装 SSH 或 Kubernetes 插件后，它的页面会出现在这里。',
} as const

/** English mirror of {@link zh}. */
export const en: Record<keyof typeof zh, string> = {
  'entry.label': 'Remote',
  'entry.tooltip': 'Remote operations: SSH and Kubernetes',
  'panel.title': 'Remote',
  'panel.backToConversation': 'Back to chat',
  'kind.ssh': 'SSH',
  'kind.kube': 'K8s',
  'empty.title': 'No remote page yet',
  'empty.hint': 'Install the SSH or Kubernetes plugin and its page appears here.',
}

/** Locale key union (zh is the source of truth). */
export type RemotePanelKey = keyof typeof zh

/** Template values accepted by the interpolator. */
export type TranslateValues = Record<string, string | number>

/**
 * Tiny interpolation: {name} -> value, leaving a missing value as its key.
 * @param dictionary - the dictionary to read from.
 * @param key - the key to translate.
 * @param values - template values.
 * @returns the translated text, or the key when the dictionary lacks it.
 */
export function t(dictionary: Record<string, string>, key: string, values?: TranslateValues): string {
  let text = dictionary[key] ?? key
  if (values !== undefined) {
    for (const [name, value] of Object.entries(values)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

/**
 * Active dictionary, picked by the document language at call time.
 * @returns the Chinese table for a zh document, the English table otherwise.
 */
export function dictionary(): Record<string, string> {
  const lang = (typeof document !== 'undefined' && document.documentElement.lang !== '' ? document.documentElement.lang : 'zh').toLowerCase()
  return lang.startsWith('zh') ? { ...zh } : { ...en }
}

/**
 * SDK translate seat wired by the browser apply() once ctx.locale is bound
 * (setRuntimeTranslate): reads the ACTIVE locale at call time, so the sidebar
 * row label and the shell header follow a runtime language switch. The
 * document-language pick stays as the unwired fallback (locale service
 * absent, module-scope early callers, unit tests without a locale service).
 */
let runtimeT: ((key: RemotePanelKey, values?: TranslateValues) => string) | undefined

/**
 * Wire the SDK translate seat; pass undefined to restore the document-language pick.
 * @param translate - the bound translate function, or undefined to clear it.
 */
export function setRuntimeTranslate(translate: ((key: RemotePanelKey, values?: TranslateValues) => string) | undefined): void {
  runtimeT = translate
}

/**
 * Translate a key in the active language, with optional {name} template params.
 * @param key - the locale key.
 * @param values - template values.
 * @returns the translated text.
 */
export function tt(key: RemotePanelKey, values?: TranslateValues): string {
  if (runtimeT !== undefined) return runtimeT(key, values)
  return t(dictionary(), key, values)
}
