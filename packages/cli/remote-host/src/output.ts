/**
 * Text tables and shell quoting for command output.
 * @module @zlink-cloudtech/remote-host/output
 */

/**
 * Render rows as a left-aligned, space-padded table with a header.
 * @param header - column titles.
 * @param rows - cell text, one array per row.
 * @returns the table text, ending with a newline (empty string for no rows).
 */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return ''
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map(row => (row[column] ?? '').length)))
  const line = (cells: readonly string[]): string => cells.map((cell, column) => column === cells.length - 1 ? cell : cell.padEnd(widths[column]!)).join('  ').trimEnd()
  return [line(header), ...rows.map(line)].join('\n') + '\n'
}

/** JSON output, pretty-printed with a trailing newline. */
export function json(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n'
}

/**
 * Quote one value for a POSIX shell: single quotes, with embedded single
 * quotes closed, escaped and reopened.
 */
export function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}
