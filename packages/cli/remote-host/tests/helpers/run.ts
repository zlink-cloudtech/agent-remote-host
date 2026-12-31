/** Drive the CLI in-process with captured output. */
import { main } from '../../src/main.ts'

/** Result of one CLI run. */
export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/** Options for one run. */
export interface RunOptions {
  env?: NodeJS.ProcessEnv
  /** Resolves when a long-running command should stop (defaults to immediately). */
  stop?: Promise<void>
  /** Called with each stdout chunk as it is written. */
  onStdout?: (text: string) => void
}

/** Run `remote-host <argv>` and capture its streams. */
export async function run(argv: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  let stdout = ''
  let stderr = ''
  const code = await main(argv, {
    stdout: text => { stdout += text; options.onStdout?.(text) },
    stderr: text => { stderr += text },
    env: options.env ?? {},
    waitForStop: () => options.stop ?? Promise.resolve(),
  }, '9.9.9')
  return { code, stdout, stderr }
}
