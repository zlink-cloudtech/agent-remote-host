/**
 * `remote-host ssh …` against an in-process ssh2 server, with a throwaway
 * data directory per run. The real home and DSH_HOME are never touched.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HostStore } from '@zlink-cloudtech/ssh-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TEST_PASSWORD, TEST_USER, TestSshServer } from '../../../core/ssh-core/tests/helpers/ssh-server.ts'
import { EXIT_CONNECTION } from '../src/commands/ssh.ts'
import { run } from './helpers/run.ts'

let server: TestSshServer
let home: string

beforeAll(async () => {
  server = await TestSshServer.start()
  home = mkdtempSync(join(tmpdir(), 'remote-host-ssh-'))
  const store = new HostStore(join(home, 'ssh.json'))
  for (const [alias, tags] of [['web', ['web']], ['db', ['db']]] as const) {
    store.create({ alias, host: '127.0.0.1', port: server.port, user: TEST_USER, auth: { kind: 'password', password: TEST_PASSWORD }, tags: [...tags], environment: 'staging' })
  }
})

afterAll(async () => {
  await server.stop()
  rmSync(home, { recursive: true, force: true })
})

describe('ssh list', () => {
  it('prints a table and filters by query', async () => {
    const all = await run(['--home', home, 'ssh', 'list'])
    expect(all.code).toBe(0)
    expect(all.stdout).toMatch(/^ALIAS\s+TARGET/)
    expect(all.stdout).toContain(`${TEST_USER}@127.0.0.1:${server.port}`)
    const one = await run(['ssh', 'list', 'db', '--home', home])
    expect(one.stdout).toContain('db')
    expect(one.stdout).not.toMatch(/^web/m)
  })

  it('emits JSON without any credential field', async () => {
    const result = await run(['--home', home, '--json', 'ssh', 'list'])
    const hosts = JSON.parse(result.stdout) as Array<Record<string, unknown>>
    expect(hosts.map(host => host.alias).sort()).toEqual(['db', 'web'])
    expect(result.stdout).not.toContain(TEST_PASSWORD)
    expect(hosts[0]).not.toHaveProperty('proxyCommand')
    expect(hosts[0]).toHaveProperty('proxyCommandConfigured', false)
  })
})

describe('ssh exec', () => {
  it('prints remote stdout and exits 0', async () => {
    const result = await run(['--home', home, 'ssh', 'exec', 'web', 'echo', 'hello'])
    expect(result).toMatchObject({ code: 0, stdout: 'hello\n' })
  })

  it('passes the remote exit code through', async () => {
    const result = await run(['--home', home, 'ssh', 'exec', 'web', 'exit 7'])
    expect(result.code).toBe(7)
  })

  it('returns the full result as JSON', async () => {
    const result = await run(['--home', home, 'ssh', 'exec', '--json', 'web', 'echo hello'])
    expect(JSON.parse(result.stdout)).toMatchObject({ success: true, exitCode: 0, stdout: 'hello\n' })
  })

  it('fails clearly for an unconfigured alias', async () => {
    const result = await run(['--home', home, 'ssh', 'exec', 'nope', 'true'])
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("host 'nope' is not configured")
  })

  it('reports a connection failure as 255', async () => {
    const store = new HostStore(join(home, 'ssh.json'))
    store.create({ alias: 'dead', host: '127.0.0.1', port: 1, user: 'x', auth: { kind: 'password', password: 'x' } })
    try {
      const result = await run(['--home', home, 'ssh', 'exec', 'dead', 'true'])
      expect(result.code).toBe(EXIT_CONNECTION)
      expect(result.stderr).toMatch(/^remote-host: /m)
    } finally {
      store.delete('dead')
    }
  })
})

describe('ssh cluster', () => {
  it('runs on every host matching a selector', async () => {
    const result = await run(['--home', home, 'ssh', 'cluster', '--env', 'staging', 'echo', 'ok'])
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('=== web (ok)')
    expect(result.stdout).toContain('=== db (ok)')
  })

  it('refuses to run without a selector', async () => {
    const result = await run(['--home', home, 'ssh', 'cluster', 'echo', 'ok'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('at least one non-empty selector')
  })
})

describe('ssh tunnel', () => {
  it('listens on 127.0.0.1 until stopped, then releases the port', async () => {
    const target = createServer(socket => { socket.end('pong') })
    await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve))
    const remotePort = (target.address() as { port: number }).port
    let stop!: () => void
    const stopped = new Promise<void>(resolve => { stop = resolve })
    let announced!: (port: number) => void
    const listening = new Promise<number>(resolve => { announced = resolve })
    const running = run(['--home', home, '--json', 'ssh', 'tunnel', 'web', '--remote-port', String(remotePort)], {
      stop: stopped,
      onStdout: text => { announced((JSON.parse(text) as { localPort: number }).localPort) },
    })
    const localPort = await listening
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(localPort, '127.0.0.1')
      let data = ''
      socket.on('data', chunk => { data += chunk.toString() })
      socket.on('end', () => resolve(data))
      socket.on('error', reject)
    })
    expect(reply).toBe('pong')
    stop()
    expect((await running).code).toBe(0)
    await expect(new Promise((resolve, reject) => {
      const socket = connect(localPort, '127.0.0.1')
      socket.on('connect', () => { socket.destroy(); resolve('connected') })
      socket.on('error', reject)
    })).rejects.toThrow(/ECONNREFUSED/)
    target.close()
  })
})

describe('ssh import', () => {
  it('imports ~/.ssh/config blocks into the CLI data directory (0600)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'remote-host-import-'))
    try {
      const config = join(dir, 'config')
      writeFileSync(config, 'Host app\n  HostName 10.1.2.3\n  User ops\n  Port 2222\nHost *\n  User x\n')
      const data = join(dir, 'data')
      const result = await run(['--home', data, 'ssh', 'import', '--from', config])
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      expect(result.stdout).toContain('imported 1 of 2')
      expect(result.stdout).toContain('skipped *: wildcard')
      const file = join(data, 'ssh.json')
      expect(JSON.parse(readFileSync(file, 'utf8')).hosts[0]).toMatchObject({ alias: 'app', host: '10.1.2.3', port: 2222, user: 'ops' })
      if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(existsSync(join(dir, 'dsh-ssh.json'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})