import { describe, expect, it } from 'vitest'
import { run } from './helpers/run.ts'

describe('remote-host entry', () => {
  it('prints usage and exits 2 without a group, 0 with --help', async () => {
    expect((await run([])).code).toBe(2)
    const help = await run(['--help'])
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('Usage: remote-host')
  })

  it('prints group help and the version', async () => {
    expect((await run(['ssh', '--help'])).stdout).toContain('Usage: remote-host ssh')
    expect((await run(['kube'])).code).toBe(2)
    const sub = await run(['ssh', 'exec', '--help'])
    expect(sub.code).toBe(0)
    expect(sub.stdout).toContain('Usage: remote-host ssh')
    expect((await run(['--version'])).stdout).toBe('9.9.9\n')
  })

  it('reports usage mistakes with exit 2', async () => {
    expect((await run(['nope', 'x'])).stderr).toContain("unknown group 'nope'")
    expect((await run(['ssh', 'bogus'])).code).toBe(2)
    expect((await run(['ssh', 'exec', 'web'])).stderr).toContain('missing <command>')
  })
})
