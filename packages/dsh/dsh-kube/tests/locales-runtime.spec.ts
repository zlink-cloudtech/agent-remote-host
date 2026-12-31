/**
 * dsh-kube locale invariants: zh is the key source and en mirrors it exactly,
 * and the module-level tt follows the SDK translate seat once the browser
 * apply() wires it (so the sidebar label follows a language switch).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { en, setRuntimeTranslate, tt, zh } from '../src/client/locales.ts'

describe('dsh-kube dictionaries', () => {
  it('zh and en carry exactly the same keys', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('has no empty copy in either language', () => {
    for (const dictionary of [zh, en]) {
      for (const [key, value] of Object.entries(dictionary)) {
        expect(value.trim(), key).not.toBe('')
      }
    }
  })

  it('names the error codes the panel branches on', () => {
    const keys = Object.keys(zh)
    expect(keys).toContain('error.E_KUBECTL_NOT_FOUND')
    expect(keys).toContain('error.E_STALE_FILE')
    expect(keys).toContain('error.E_APPLY_FAILED')
  })
})

describe('dsh-kube tt runtime wiring', () => {
  afterEach(() => { setRuntimeTranslate(undefined) })

  it('prefers the wired SDK translate seat (reads the active locale at call time)', () => {
    setRuntimeTranslate(key => `RU(${key})`)
    expect(tt('entry.label')).toBe('RU(entry.label)')
  })

  it('falls back to the document-language dictionary when unwired', () => {
    const label = tt('entry.label')
    expect(label.startsWith('RU(')).toBe(false)
    expect(label).toBe('K8s')
  })

  it('passes template params through to the wired seat', () => {
    setRuntimeTranslate((key, values) => `${key}:${String(values?.count)}`)
    expect(tt('clusters.contextCount', { count: 3 })).toBe('clusters.contextCount:3')
  })

  it('interpolates template params in the document-language fallback', () => {
    expect(tt('clusters.contextCount', { count: 3 })).toContain('3')
  })
})
