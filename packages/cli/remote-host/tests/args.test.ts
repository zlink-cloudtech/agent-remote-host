import { describe, expect, it } from 'vitest'
import { intOption, listOption, parseTokens, UsageError } from '../src/args.ts'
import { resolveDataDir } from '../src/context.ts'
import { shellQuote, table } from '../src/output.ts'

const SPECS = { timeout: { type: 'string' as const }, recursive: { type: 'boolean' as const, short: 'r' } }

describe('parseTokens', () => {
  it('keeps every token after the verbatim boundary, options included', () => {
    const args = parseTokens(['--timeout', '5', 'web', 'ls', '-la', '--timeout', '9'], SPECS, 1)
    expect(args.values).toEqual({ timeout: '5' })
    expect(args.positionals).toEqual(['web'])
    expect(args.rest).toEqual(['ls', '-la', '--timeout', '9'])
  })

  it('parses options before the first tail positional when the tail starts at once', () => {
    const args = parseTokens(['--timeout', '3', 'echo', '--timeout', '9'], SPECS, 0)
    expect(args.values).toEqual({ timeout: '3' })
    expect(args.rest).toEqual(['echo', '--timeout', '9'])
  })

  it('drops a leading -- before the verbatim tail', () => {
    expect(parseTokens(['web', '--', '-x'], SPECS, 1).rest).toEqual(['-x'])
    expect(parseTokens(['--', 'echo', '--help'], SPECS, 0).rest).toEqual(['echo', '--help'])
  })

  it('parses =value, short booleans and rejects unknown options', () => {
    expect(parseTokens(['--timeout=7', '-r', 'a'], SPECS).values).toEqual({ timeout: '7', recursive: true })
    expect(() => parseTokens(['--nope'], SPECS)).toThrow(UsageError)
    expect(() => parseTokens(['--timeout'], SPECS)).toThrow(/needs a value/)
    expect(() => parseTokens(['--recursive=1'], SPECS)).toThrow(/takes no value/)
  })

  it('validates integers and splits lists', () => {
    expect(intOption(parseTokens(['--timeout', '12'], SPECS), 'timeout')).toBe(12)
    expect(() => intOption(parseTokens(['--timeout', '0'], SPECS), 'timeout')).toThrow(/positive integer/)
    expect(listOption(parseTokens(['--timeout', 'a, b,,c'], SPECS), 'timeout')).toEqual(['a', 'b', 'c'])
  })
})

describe('resolveDataDir', () => {
  it('prefers --home, then REMOTE_HOST_HOME, then ~/.remote-host', () => {
    expect(resolveDataDir('/flag', { REMOTE_HOST_HOME: '/env' }, '/home/u')).toBe('/flag')
    expect(resolveDataDir(undefined, { REMOTE_HOST_HOME: '~/rh' }, '/home/u')).toBe('/home/u/rh')
    expect(resolveDataDir(undefined, { REMOTE_HOST_HOME: '  ' }, '/home/u')).toBe('/home/u/.remote-host')
  })

  it('never falls back to DSH_HOME', () => {
    expect(resolveDataDir(undefined, { DSH_HOME: '/dsh' }, '/home/u')).toBe('/home/u/.remote-host')
  })
})

describe('output', () => {
  it('pads columns and renders nothing for no rows', () => {
    expect(table(['A', 'BB'], [['xyz', '1'], ['q', '22']])).toBe('A    BB\nxyz  1\nq    22\n')
    expect(table(['A'], [])).toBe('')
  })

  it('single-quotes values for a POSIX shell', () => {
    expect(shellQuote("/a b/it's")).toBe("'/a b/it'\\''s'")
  })
})
