/**
 * Remote shell dictionaries and their runtime wiring.
 *
 * zh is the key source and en mirrors it, so a key added on one side only is a
 * test failure rather than a silent English fallback in the GUI. The runtime
 * seat checks that the module-level `tt` prefers the locale service bound by
 * the browser apply() and reads the active language at call time.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { en, setRuntimeTranslate, tt, zh } from '../src/client/locales.ts'

describe('remote shell dictionaries', () => {
  afterEach(() => { setRuntimeTranslate(undefined) })

  it('keeps the English dictionary in step with the Chinese key source', () => {
    // Given zh as the key source and en as its mirror
    // Then both sides expose exactly the same keys, none of them empty
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const value of Object.values(en)) expect(value).not.toBe('')
    for (const value of Object.values(zh)) expect(value).not.toBe('')
  })

  it('prefers the wired SDK translate seat (active locale at call time)', () => {
    // Given the browser half wired the locale service into tt
    setRuntimeTranslate(key => `RU(${key})`)

    // When a surface asks for a label
    // Then the seat answers, so a language switch needs no reload
    expect(tt('entry.label')).toBe('RU(entry.label)')
  })

  it('falls back to the document-language dictionary when no seat is wired', () => {
    // Given a surface rendered before (or without) the locale service
    const label = tt('entry.label')

    // Then it still gets real copy instead of the raw key
    expect(label.startsWith('RU(')).toBe(false)
    expect(label).not.toBe('entry.label')
    expect(label.length).toBeGreaterThan(0)
  })

  it('passes template params through to the wired seat', () => {
    // Given a seat that renders its params
    setRuntimeTranslate((key, values) => `${key}:${String(values?.count)}`)

    // When a key with params is translated
    // Then the params reach the seat untouched
    expect(tt('entry.label', { count: 2 })).toBe('entry.label:2')
  })
})
