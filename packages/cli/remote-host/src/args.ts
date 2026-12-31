/**
 * A small argv parser with one property the CLI needs and `node:util`
 * `parseArgs` lacks: after a given number of positionals, every remaining
 * token is taken verbatim, so `ssh exec web ls -la` hands `-la` to the
 * remote command instead of reading it as an option.
 * @module @zlink-cloudtech/remote-host/args
 */

/** One option a command accepts. */
export interface OptionSpec {
  /** `boolean` takes no value; `string` takes the next token or `=value`. */
  type: 'boolean' | 'string'
  /** Single-letter alias (`-r`). */
  short?: string
}

/** Options by long name. */
export type OptionSpecs = Record<string, OptionSpec>

/** The parsed shape. */
export interface ParsedArgs {
  /** Option values by long name; booleans are `true` when present. */
  values: Record<string, string | boolean>
  /** Positionals before the verbatim tail. */
  positionals: string[]
  /** Tokens after the verbatim boundary (a leading `--` is dropped). */
  rest: string[]
}

/** A command-line mistake; the CLI prints it with usage and exits 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError'
}

/**
 * Parse tokens against an option table.
 * @param tokens - argv slice to parse.
 * @param specs - accepted options.
 * @param restAfter - positionals to collect before the next positional starts the verbatim tail
 *   (options before that point are still parsed; Infinity: no tail).
 * @returns option values, positionals and the verbatim tail.
 */
export function parseTokens(tokens: readonly string[], specs: OptionSpecs, restAfter = Number.POSITIVE_INFINITY): ParsedArgs {
  const values: Record<string, string | boolean> = {}
  const positionals: string[] = []
  const byShort = new Map(Object.entries(specs).flatMap(([name, spec]) => spec.short === undefined ? [] : [[spec.short, name] as const]))
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    if (token === '--') {
      index += 1
      while (index < tokens.length && positionals.length < restAfter) positionals.push(tokens[index++]!)
      break
    }
    if (token.startsWith('--') && token.length > 2) {
      const eq = token.indexOf('=')
      const name = eq < 0 ? token.slice(2) : token.slice(2, eq)
      const spec = specs[name]
      if (spec === undefined) throw new UsageError(`unknown option --${name}`)
      if (spec.type === 'boolean') {
        if (eq >= 0) throw new UsageError(`option --${name} takes no value`)
        values[name] = true
        index += 1
        continue
      }
      if (eq >= 0) {
        values[name] = token.slice(eq + 1)
        index += 1
        continue
      }
      const value = tokens[index + 1]
      if (value === undefined) throw new UsageError(`option --${name} needs a value`)
      values[name] = value
      index += 2
      continue
    }
    if (token.startsWith('-') && token.length === 2) {
      const name = byShort.get(token.slice(1))
      if (name === undefined) throw new UsageError(`unknown option ${token}`)
      const spec = specs[name]!
      if (spec.type === 'boolean') {
        values[name] = true
        index += 1
        continue
      }
      const value = tokens[index + 1]
      if (value === undefined) throw new UsageError(`option ${token} needs a value`)
      values[name] = value
      index += 2
      continue
    }
    // The first positional past the boundary starts the verbatim tail.
    if (positionals.length >= restAfter) break
    positionals.push(token)
    index += 1
  }
  let rest = tokens.slice(index)
  if (rest[0] === '--') rest = rest.slice(1)
  return { values, positionals, rest }
}

/** Read a string option, or undefined when absent. */
export function stringOption(args: ParsedArgs, name: string): string | undefined {
  const value = args.values[name]
  return typeof value === 'string' ? value : undefined
}

/** Read a positive integer option, or undefined when absent. */
export function intOption(args: ParsedArgs, name: string): number | undefined {
  const raw = stringOption(args, name)
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new UsageError(`--${name} must be a positive integer`)
  return value
}

/** Read a comma-separated list option, or undefined when absent. */
export function listOption(args: ParsedArgs, name: string): string[] | undefined {
  const raw = stringOption(args, name)
  if (raw === undefined) return undefined
  return raw.split(',').map(part => part.trim()).filter(part => part !== '')
}