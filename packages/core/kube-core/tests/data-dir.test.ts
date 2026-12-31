/**
 * kube-core picks no location on its own: every file lives under the data
 * directory the app passes, and the process env is left alone unless the
 * app opts into the projection.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ClusterStore, KubeEngine, kubeDataPaths } from '../src/index.ts'
import { makeFakeKubectl } from './helpers/fake-kubectl.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kube-core-data-'))
  dirs.push(dir)
  return dir
}

describe('kubeDataPaths', () => {
  it('uses the neutral default names under the data directory', () => {
    expect(kubeDataPaths('/data')).toEqual({
      store: join('/data', 'kube.json'),
      stateFile: join('/data', 'kube.active'),
      backups: join('/data', 'kube-backups'),
      profileBackups: join('/data', 'kube-profile-backups'),
    })
  })

  it('takes per-file name overrides', () => {
    expect(kubeDataPaths('/data', { store: 'dsh-kube.json', stateFile: 'dsh-kube.active' }).stateFile).toBe(join('/data', 'dsh-kube.active'))
  })
})

describe('KubeEngine data directory', () => {
  it('writes the state file under dataDir and leaves env alone by default', async () => {
    const dir = tempDir()
    const fake = makeFakeKubectl(join(dir, 'bin'))
    fake.setView({ 'current-context': 'a', contexts: [{ name: 'a', context: { cluster: 'c', user: 'u' } }] })
    const config = join(dir, 'config')
    writeFileSync(config, 'apiVersion: v1\ncurrent-context: a\nkind: Config\n', { mode: 0o600 })
    const paths = kubeDataPaths(dir)
    const store = new ClusterStore(paths.store)
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh' }
    const engine = new KubeEngine(store, { dataDir: dir, kubectlPath: fake.bin, home: dir, env, platform: 'darwin' })
    const cluster = store.create({ name: 'a', kubeconfigPaths: [config] })
    await engine.activate(cluster.id)
    expect(readFileSync(paths.stateFile, 'utf8')).toBe(config + '\n')
    expect(env.KUBECONFIG).toBeUndefined()
    expect(existsSync(join(dir, 'dsh-kube.active'))).toBe(false)
    engine.dispose()
  })
})
