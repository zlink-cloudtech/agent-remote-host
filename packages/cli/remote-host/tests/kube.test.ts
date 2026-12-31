/**
 * `remote-host kube …` with a fake kubectl (REMOTE_HOST_KUBECTL) and a
 * throwaway data directory. No cluster is contacted; no real rc file is read.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClusterStore, kubeDataPaths } from '@zlink-cloudtech/kube-core'
import { afterEach, describe, expect, it } from 'vitest'
import { makeFakeKubectl, type FakeKubectl } from '../../../core/kube-core/tests/helpers/fake-kubectl.ts'
import { run } from './helpers/run.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

interface Fixture {
  home: string
  config: string
  fake: FakeKubectl
  env: NodeJS.ProcessEnv
}

function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'remote-host-kube-'))
  dirs.push(dir)
  const home = join(dir, 'data')
  const fake = makeFakeKubectl(join(dir, 'bin'))
  fake.setView({
    'current-context': 'prod',
    contexts: [
      { name: 'prod', context: { cluster: 'sh-prod', user: 'admin' } },
      { name: 'staging', context: { cluster: 'sh-stage', user: 'admin', namespace: 'apps' } },
    ],
  })
  const config = join(dir, 'config')
  writeFileSync(config, 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n', { mode: 0o600 })
  new ClusterStore(kubeDataPaths(home).store).create({ name: 'prod-cluster', kubeconfigPaths: [config] })
  return { home, config, fake, env: { REMOTE_HOST_KUBECTL: fake.bin, SHELL: '/bin/zsh', HOME: dir } }
}

describe('kube list / contexts', () => {
  it('lists registered clusters and their contexts by name', async () => {
    const f = makeFixture()
    const list = await run(['--home', f.home, 'kube', 'list'], { env: f.env })
    expect(list.code).toBe(0)
    expect(list.stdout).toContain('prod-cluster')
    const contexts = await run(['--home', f.home, 'kube', 'contexts', 'prod-cluster'], { env: f.env })
    expect(contexts.code).toBe(0)
    expect(contexts.stdout).toMatch(/staging\s+sh-stage\s+admin\s+apps/)
    expect(contexts.stderr).toContain('is not active')
  })

  it('needs an active cluster when none is named', async () => {
    const f = makeFixture()
    const result = await run(['--home', f.home, 'kube', 'contexts'], { env: f.env })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('no cluster is active')
  })
})

describe('kube activate / use / deactivate', () => {
  it('prints an export line, switches with a backup, and clears the state file', async () => {
    const f = makeFixture()
    const paths = kubeDataPaths(f.home)
    const activated = await run(['--home', f.home, 'kube', 'activate', 'prod-cluster'], { env: f.env })
    expect(activated.code).toBe(0)
    expect(activated.stdout).toBe(`export KUBECONFIG='${f.config}'\n`)
    expect(readFileSync(paths.stateFile, 'utf8')).toBe(f.config + '\n')
    expect(f.env.KUBECONFIG).toBeUndefined()

    const used = await run(['--home', f.home, 'kube', 'use', 'staging'], { env: f.env })
    expect(used.stderr).toBe('')
    expect(used.code).toBe(0)
    expect(used.stdout).toContain("'prod' -> 'staging'")
    expect(readFileSync(f.config, 'utf8')).toBe('apiVersion: v1\ncurrent-context: staging\nkind: Config\n')
    expect(readdirSync(paths.backups)).toHaveLength(1)

    // The fake kubectl serves a fixed view; point it at the new context.
    f.fake.setView({
      'current-context': 'staging',
      contexts: [
        { name: 'prod', context: { cluster: 'sh-prod', user: 'admin' } },
        { name: 'staging', context: { cluster: 'sh-stage', user: 'admin', namespace: 'apps' } },
      ],
    })
    const again = await run(['--home', f.home, 'kube', 'use', 'staging'], { env: f.env })
    expect(again.stdout).toContain("already 'staging'")

    const off = await run(['--home', f.home, 'kube', 'deactivate'], { env: f.env })
    expect(off).toMatchObject({ code: 0, stdout: 'unset KUBECONFIG\n' })
    expect(existsSync(paths.stateFile)).toBe(false)
  })

  it('refuses to switch an inactive cluster and reports the stable code', async () => {
    const f = makeFixture()
    const result = await run(['--home', f.home, 'kube', 'use', 'staging', '--cluster', 'prod-cluster'], { env: f.env })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[E_CLUSTER_NOT_ACTIVE]')
    expect(readFileSync(f.config, 'utf8')).toContain('current-context: prod')
  })

  it('rejects an unknown context without writing', async () => {
    const f = makeFixture()
    await run(['--home', f.home, 'kube', 'activate', 'prod-cluster'], { env: f.env })
    const result = await run(['--home', f.home, 'kube', 'use', 'nope'], { env: f.env })
    expect(result.stderr).toContain('[E_CONTEXT_NOT_FOUND]')
    expect(existsSync(kubeDataPaths(f.home).backups)).toBe(false)
  })

  it('never writes a shell profile', async () => {
    const f = makeFixture()
    await run(['--home', f.home, 'kube', 'activate', 'prod-cluster'], { env: f.env })
    expect(existsSync(join(f.env.HOME!, '.zshenv'))).toBe(false)
    expect(existsSync(join(f.env.HOME!, '.zshrc'))).toBe(false)
  })
})