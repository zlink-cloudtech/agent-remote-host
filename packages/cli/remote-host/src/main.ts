/**
 * remote-host: command-line app over ssh-core and kube-core.
 *
 * The CLI keeps its own data directory (`~/.remote-host`, overridable with
 * `--home` or `$REMOTE_HOST_HOME`) and never reads or writes the DSH
 * plugin's files under `$DSH_HOME`.
 * @module @zlink-cloudtech/remote-host
 */

import { KubeError } from '@zlink-cloudtech/kube-core'
import { parseTokens, UsageError, type OptionSpecs } from './args.ts'
import { HOME_ENV, type CliIo } from './context.ts'
import { KUBE_USAGE, runKube } from './commands/kube.ts'
import { runSsh, SSH_USAGE } from './commands/ssh.ts'

/** Exit code for a command-line mistake. */
export const EXIT_USAGE = 2

/** Exit code for an operation that failed. */
export const EXIT_FAILURE = 1

/** Options accepted before and after the command. */
const GLOBAL_OPTIONS: OptionSpecs = {
  home: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
}

/**
 * Read global options from the front of argv.
 * @param argv - full argument list.
 * @returns the global option values and the index of the first other token.
 */
function readGlobals(argv: readonly string[]): { values: Record<string, string | boolean>; index: number } {
  let index = 0
  while (index < argv.length && argv[index]!.startsWith('-')) {
    const token = argv[index]!
    const name = token.startsWith('--') ? token.slice(2).split('=')[0]! : token === '-h' ? 'help' : ''
    if (GLOBAL_OPTIONS[name] === undefined) throw new UsageError(`unknown option ${token}`)
    index += GLOBAL_OPTIONS[name]!.type === 'string' && !token.includes('=') ? 2 : 1
  }
  return { values: parseTokens(argv.slice(0, index), GLOBAL_OPTIONS).values, index }
}

const USAGE = [
  'Usage: remote-host [--home <dir>] [--json] <group> <command> [options]',
  '',
  'Groups:',
  '  ssh     Run commands, transfer files and forward ports on configured hosts',
  '  kube    Read and switch kubeconfig contexts of registered clusters',
  '',
  'Global options:',
  `  --home <dir>   Data directory (default ~/.remote-host, or $${HOME_ENV})`,
  '  --json         Machine-readable output',
  '  -h, --help     Show help',
  '  --version      Show the version',
  '',
  "Run 'remote-host <group> --help' for the commands of a group.",
  '',
].join('\n')

/**
 * Run the CLI once.
 * @param argv - arguments after the executable and script path.
 * @param io - output streams, environment and stop signal.
 * @param version - the package version for `--version`.
 * @returns the process exit code.
 */
export async function main(argv: readonly string[], io: CliIo, version: string): Promise<number> {
  try {
    if (argv[0] === '--version' || argv[0] === '-v') {
      io.stdout(version + '\n')
      return 0
    }
    // Global options may precede the group; read them up to the group name.
    // Everything after the group and command belongs to the subcommand.
    const { values, index } = readGlobals(argv)
    const group = argv[index]
    const command = argv[index + 1]
    const tokens = argv.slice(index + 2)
    // Help is recognised only before the command, as the command, or right after
    // it, so `ssh exec web ls -h` still passes -h to the remote command.
    const isHelp = (token: string | undefined): boolean => token === '--help' || token === '-h'
    const wantsHelp = values.help === true || isHelp(command) || isHelp(tokens[0])
    if (group === undefined) {
      if (wantsHelp) {
        io.stdout(USAGE)
        return 0
      }
      io.stderr(USAGE)
      return EXIT_USAGE
    }
    if (group !== 'ssh' && group !== 'kube') throw new UsageError(`unknown group '${group}'`)
    const groupUsage = group === 'ssh' ? SSH_USAGE : KUBE_USAGE
    if (wantsHelp || command === undefined) {
      if (wantsHelp) {
        io.stdout(groupUsage)
        return 0
      }
      io.stderr(groupUsage)
      return EXIT_USAGE
    }
    // Global options may also follow the command: every subcommand parser
    // accepts them and merges them over the ones given here.
    const home = typeof values.home === 'string' ? values.home : undefined
    const global = { ...(home !== undefined ? { home } : {}), json: values.json === true }
    return group === 'ssh'
      ? await runSsh(command, tokens, global, io, GLOBAL_OPTIONS)
      : await runKube(command, tokens, global, io, GLOBAL_OPTIONS)
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`remote-host: ${error.message}\n`)
      io.stderr("Run 'remote-host --help' for usage.\n")
      return EXIT_USAGE
    }
    const message = error instanceof Error ? error.message : String(error)
    const code = error instanceof KubeError ? ` [${error.code}]` : ''
    io.stderr(`remote-host: ${message}${code}\n`)
    return EXIT_FAILURE
  }
}