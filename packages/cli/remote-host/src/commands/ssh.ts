/**
 * `remote-host ssh …`: run commands, move files and forward ports on hosts
 * from the CLI's own host store (`<data dir>/ssh.json`).
 * @module @zlink-cloudtech/remote-host/commands/ssh
 */

import { join } from 'node:path'
import { hasClusterSelector, HostStore, SshEngine, type SshHostSummary } from '@zlink-cloudtech/ssh-core'
import { intOption, listOption, parseTokens, stringOption, UsageError, type OptionSpecs, type ParsedArgs } from '../args.ts'
import { resolveCommon, SSH_STORE_NAME, type CliIo, type CommonOptions, type GlobalOptions } from '../context.ts'
import { json, table } from '../output.ts'

/** Exit code for a remote command that hit its timeout (as timeout(1)). */
export const EXIT_TIMEOUT = 124

/** Exit code when the CLI itself could not run the remote command (as ssh(1)). */
export const EXIT_CONNECTION = 255

export const SSH_USAGE = [
  'Usage: remote-host ssh <command> [options]',
  '',
  'Commands:',
  '  list [query]                              List configured hosts',
  '  exec <alias> <command…> [--timeout ms]    Run a command; exits with the remote exit code',
  '  upload <alias> <local> <remote> [-r]      Copy a local file (or directory with -r) to the host',
  '  download <alias> <remote> <local>         Copy a remote file to this machine',
  '  tunnel <alias> --remote-port N            Forward 127.0.0.1:<local-port> until Ctrl-C',
  '         [--remote-host H] [--local-port N]',
  '  cluster <command…> [--aliases a,b] [--env E] [--tags t1,t2]',
  '         [--max-workers N] [--timeout ms]   Run on every matching host (one selector required)',
  '  import [--from path]                      Import Host blocks from ~/.ssh/config',
  '',
  'Hosts live in <data dir>/ssh.json (owner-only). Add or edit hosts there by hand,',
  'or import them from ~/.ssh/config; the JSON format is documented in the README.',
  '',
].join('\n')

/** The secret-free row `ssh list` prints (the ProxyCommand text stays out). */
function listRow(summary: SshHostSummary): Record<string, unknown> {
  const { proxyCommand, ...rest } = summary
  return { ...rest, proxyCommandConfigured: proxyCommand !== undefined }
}

/** Open the store and engine for one invocation; the caller disposes. */
function openEngine(common: CommonOptions): SshEngine {
  return new SshEngine(new HostStore(join(common.dataDir, SSH_STORE_NAME)))
}

/** Fail early with a clear message when an alias is not configured. */
function requireAlias(engine: SshEngine, alias: string, common: CommonOptions): void {
  if (engine.find(alias) === undefined) {
    throw new Error(`host '${alias}' is not configured in ${join(common.dataDir, SSH_STORE_NAME)}; add it there or run 'remote-host ssh import'`)
  }
}

/** Positional at `index`, or a usage error naming it. */
function required(positionals: readonly string[], index: number, name: string): string {
  const value = positionals[index]
  if (value === undefined || value === '') throw new UsageError(`missing <${name}>`)
  return value
}

/**
 * Run one `ssh` subcommand.
 * @param command - the subcommand name.
 * @param tokens - tokens after the subcommand.
 * @param global - global options given before the group.
 * @param io - output streams and stop signal.
 * @param specs - global option table, merged into every subcommand's table.
 * @returns the process exit code.
 */
export async function runSsh(command: string, tokens: readonly string[], global: GlobalOptions, io: CliIo, specs: OptionSpecs): Promise<number> {
  const common: CommonOptions = resolveCommon(global, {}, io.env)
  const parse = (extra: OptionSpecs, restAfter?: number): ParsedArgs => {
    const args = parseTokens(tokens, { ...specs, ...extra }, restAfter)
    Object.assign(common, resolveCommon(global, args.values, io.env))
    return args
  }
  switch (command) {
    case 'list': {
      const args = parse({})
      if (args.positionals.length > 1) throw new UsageError('list takes at most one query')
      const engine = openEngine(common)
      try {
        const hosts = engine.list(args.positionals[0])
        if (common.json) io.stdout(json(hosts.map(listRow)))
        else if (hosts.length === 0) io.stderr(`no hosts configured in ${join(common.dataDir, SSH_STORE_NAME)}\n`)
        else io.stdout(table(['ALIAS', 'TARGET', 'AUTH', 'ENV', 'TAGS'], hosts.map(host => [
          host.alias,
          `${host.user}@${host.host}:${host.port}`,
          host.auth,
          host.environment ?? '',
          host.tags.join(','),
        ])))
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'exec': {
      const args = parse({ timeout: { type: 'string' } }, 1)
      const alias = required(args.positionals, 0, 'alias')
      const remote = args.rest.join(' ')
      if (remote.trim() === '') throw new UsageError('missing <command>')
      const engine = openEngine(common)
      try {
        requireAlias(engine, alias, common)
        let result
        try {
          result = await engine.exec(alias, remote, intOption(args, 'timeout'))
        } catch (error) {
          // Connect, authentication and transport failures: like ssh(1), exit 255.
          io.stderr(`remote-host: ${error instanceof Error ? error.message : String(error)}\n`)
          return EXIT_CONNECTION
        }
        const code = result.timedOut ? EXIT_TIMEOUT : result.exitCode ?? EXIT_CONNECTION
        if (common.json) {
          io.stdout(json(result))
        } else {
          if (result.stdout !== '') io.stdout(result.stdout)
          if (result.stderr !== '') io.stderr(result.stderr)
          if (result.timedOut) io.stderr(`remote-host: command timed out after ${result.durationMs} ms\n`)
          else if (result.error !== undefined) io.stderr(`remote-host: ${result.error}\n`)
        }
        return code
      } finally {
        engine.dispose()
      }
    }
    case 'upload': {
      const args = parse({ recursive: { type: 'boolean', short: 'r' } })
      const alias = required(args.positionals, 0, 'alias')
      const local = required(args.positionals, 1, 'local')
      const remote = required(args.positionals, 2, 'remote')
      if (args.positionals.length > 3) throw new UsageError('upload takes exactly <alias> <local> <remote>')
      const engine = openEngine(common)
      try {
        requireAlias(engine, alias, common)
        const result = await engine.upload(alias, local, remote, args.values.recursive === true)
        io.stdout(common.json ? json(result) : `uploaded ${result.files} file(s), ${result.bytes} bytes to ${alias}:${remote}\n`)
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'download': {
      const args = parse({})
      const alias = required(args.positionals, 0, 'alias')
      const remote = required(args.positionals, 1, 'remote')
      const local = required(args.positionals, 2, 'local')
      if (args.positionals.length > 3) throw new UsageError('download takes exactly <alias> <remote> <local>')
      const engine = openEngine(common)
      try {
        requireAlias(engine, alias, common)
        const result = await engine.download(alias, remote, local)
        io.stdout(common.json ? json(result) : `downloaded ${result.bytes} bytes to ${local}\n`)
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'tunnel': {
      const args = parse({ 'remote-port': { type: 'string' }, 'remote-host': { type: 'string' }, 'local-port': { type: 'string' } })
      const alias = required(args.positionals, 0, 'alias')
      const remotePort = intOption(args, 'remote-port')
      if (remotePort === undefined) throw new UsageError('missing --remote-port')
      const remoteHost = stringOption(args, 'remote-host')
      const localPort = intOption(args, 'local-port')
      const engine = openEngine(common)
      try {
        requireAlias(engine, alias, common)
        const info = await engine.startTunnel(alias, {
          remotePort,
          ...(remoteHost !== undefined ? { remoteHost } : {}),
          ...(localPort !== undefined ? { localPort } : {}),
        })
        io.stdout(common.json ? json(info) : `forwarding 127.0.0.1:${info.localPort} -> ${info.remoteHost}:${info.remotePort} via ${alias} (Ctrl-C to stop)\n`)
        await io.waitForStop()
        engine.stopTunnel(info.id)
        return 0
      } finally {
        engine.dispose()
      }
    }
    case 'cluster': {
      const args = parse({
        aliases: { type: 'string' },
        env: { type: 'string' },
        tags: { type: 'string' },
        'max-workers': { type: 'string' },
        timeout: { type: 'string' },
      }, 0)
      const remote = args.rest.join(' ')
      if (remote.trim() === '') throw new UsageError('missing <command>')
      const aliases = listOption(args, 'aliases')
      const environment = stringOption(args, 'env')
      const tags = listOption(args, 'tags')
      const selector = {
        ...(aliases !== undefined ? { aliases } : {}),
        ...(environment !== undefined ? { environment } : {}),
        ...(tags !== undefined ? { tags } : {}),
      }
      if (!hasClusterSelector(selector)) throw new UsageError('cluster needs at least one non-empty selector: --aliases, --env or --tags')
      const timeoutMs = intOption(args, 'timeout')
      const maxWorkers = intOption(args, 'max-workers')
      const engine = openEngine(common)
      try {
        const results = await engine.cluster({
          command: remote,
          ...selector,
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          ...(maxWorkers !== undefined ? { maxWorkers } : {}),
        })
        if (common.json) {
          io.stdout(json(results))
        } else if (results.length === 0) {
          io.stderr('no configured host matched the selector\n')
        } else {
          for (const result of results) {
            const status = result.ok ? 'ok' : result.timedOut === true ? 'timed out' : result.error ?? `exit ${result.exitCode ?? '?'}`
            io.stdout(`=== ${result.alias} (${status})\n`)
            if (result.stdout !== undefined && result.stdout !== '') io.stdout(result.stdout.endsWith('\n') ? result.stdout : result.stdout + '\n')
            if (result.stderr !== undefined && result.stderr !== '') io.stderr(result.stderr.endsWith('\n') ? result.stderr : result.stderr + '\n')
          }
        }
        return results.length > 0 && results.every(result => result.ok) ? 0 : 1
      } finally {
        engine.dispose()
      }
    }
    case 'import': {
      const args = parse({ from: { type: 'string' } })
      if (args.positionals.length > 0) throw new UsageError('import takes no positional arguments')
      const store = new HostStore(join(common.dataDir, SSH_STORE_NAME), stringOption(args, 'from'))
      const result = store.importFromSshConfig()
      if (common.json) {
        io.stdout(json(result))
      } else {
        io.stdout(`imported ${result.added} of ${result.parsed} host block(s) into ${store.path}\n`)
        for (const block of result.skippedBlocks) io.stdout(`  skipped ${block.name}: ${block.reason}\n`)
      }
      return 0
    }
    default:
      throw new UsageError(command === '' ? 'missing ssh command' : `unknown ssh command '${command}'`)
  }
}