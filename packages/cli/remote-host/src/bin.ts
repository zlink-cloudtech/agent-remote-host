#!/usr/bin/env node
/**
 * `remote-host` executable: wires process I/O and signals into {@link main}.
 * @module @zlink-cloudtech/remote-host/bin
 */

import { readFileSync } from 'node:fs'
import { main } from './main.ts'

/** Package version, read from the manifest next to src/ and lib/. */
function packageVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown }
    return typeof manifest.version === 'string' ? manifest.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

const code = await main(process.argv.slice(2), {
  stdout: text => { process.stdout.write(text) },
  stderr: text => { process.stderr.write(text) },
  env: process.env,
  waitForStop: () => new Promise<void>(resolve => {
    const stop = (): void => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      resolve()
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  }),
}, packageVersion())

// Pooled SSH sockets are closed by dispose(); exit explicitly so a lingering
// handle (a half-closed socket, a child ProxyCommand) never keeps the CLI alive.
process.exit(code)
