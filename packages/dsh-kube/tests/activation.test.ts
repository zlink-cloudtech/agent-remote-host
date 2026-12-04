/**
 * Activation tests: the shell-profile transaction, manual activation, drift
 * detection, switching between clusters/profiles, the stale guard and the
 * store guards that keep an active cluster from being removed or re-pathed.
 *
 * Every profile and kubeconfig lives in a temp directory; the real home is
 * never touched.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupStore } from '../src/backups.ts'
import { KubeEngine } from '../src/engine.ts'
import { ClusterStore, KubeError } from '../src/store.ts'
import { scanBlocks, spliceBlock, renderBlock } from '../src/profile.ts'
import { makeFakeKubectl, type FakeKubectl } from './helpers/fake-kubectl.ts'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const VIEW = {
  'current-context': 'prod',
  contexts: [
    { name: 'prod', context: { cluster: 'sh-prod', user: 'admin' } },
    { name: 'staging', context: { cluster: 'sh-stage', user: 'admin' } },
  ],
}

interface Fixture {
  dir: string
  fake: FakeKubectl
  store: ClusterStore
  engine: KubeEngine
  profile: string
  profile2: string
  original: string
  prod: { id: string }
  staging: { id: string }
  config: string
  config2: string
}

function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-activation-'))
  dirs.push(dir)
  const fake = makeFakeKubectl(join(dir, 'bin'))
  fake.setView(VIEW)
  const config = join(dir, 'config')
  const config2 = join(dir, 'config2')
  writeFileSync(config, 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n', { mode: 0o600 })
  writeFileSync(config2, 'apiVersion: v1\ncurrent-context: staging\nkind: Config\n', { mode: 0o600 })
  const profile = join(dir, '.zshrc')
  const profile2 = join(dir, '.bashrc')
  const original = 'export FOO=1\nexport KUBECONFIG=/old\n'
  writeFileSync(profile, original, { mode: 0o640 })
  writeFileSync(profile2, original, { mode: 0o640 })
  const store = new ClusterStore(join(dir, 'dsh-kube.json'))
  const engine = new KubeEngine(store, {
    kubectlPath: fake.bin,
    backups: new BackupStore(join(dir, 'backups')),
    home: dir,
    shellProfilePath: profile,
    profileBackups: join(dir, 'profile-backups'),
    env: { SHELL: '/bin/zsh' },
    platform: 'darwin',
  })
  const prod = store.create({ name: 'prod', kubeconfigPaths: [config] })
  const staging = store.create({ name: 'staging', kubeconfigPaths: [config2] })
  return { dir, fake, store, engine, profile, profile2, original, prod, staging, config, config2 }
}

/** The stable code of a rejected activation call. */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    expect(error).toBeInstanceOf(KubeError)
    return (error as KubeError).code
  }
  throw new Error('expected the call to reject')
}

describe('shell-profile activation', () => {
  it('writes one managed block, backs up the profile and unlocks apply', async () => {
    const f = makeFixture()
    const status = await f.engine.activate(f.prod.id)
    expect(status.active).toBe(true)
    expect(status.effective).toBe(true)
    expect(status.clusterId).toBe(f.prod.id)
    expect(status.effector).toBe('shell-profile')
    expect(status.files).toEqual([f.config])

    const text = readFileSync(f.profile, 'utf8')
    const scan = scanBlocks(text)
    expect(scan.blocks).toHaveLength(1)
    expect(scan.blocks[0]!.clusterId).toBe(f.prod.id)
    expect(scan.blocks[0]!.exportLine).toContain(f.config)
    expect(text.startsWith(f.original)).toBe(true)
    const backups = readdirSync(join(f.dir, 'profile-backups'))
    expect(backups).toHaveLength(1)
    expect(statSync(join(f.dir, 'profile-backups', backups[0]!)).mode & 0o777).toBe(0o600)

    const applied = await f.engine.apply(f.prod.id, 'staging')
    expect(applied.current).toBe('staging')
    expect(readFileSync(f.config, 'utf8')).toContain('current-context: staging')
  })

  it('removes only the block and restores the original profile', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    expect(readFileSync(f.profile, 'utf8')).not.toBe(f.original)
    const status = await f.engine.deactivate()
    expect(status.active).toBe(false)
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })

  it('switches activation to another cluster in the same profile', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    const status = await f.engine.activate(f.staging.id)
    expect(status.clusterId).toBe(f.staging.id)
    const scan = scanBlocks(readFileSync(f.profile, 'utf8'))
    expect(scan.blocks).toHaveLength(1)
    expect(scan.blocks[0]!.clusterId).toBe(f.staging.id)
    expect(await codeOf(f.engine.apply(f.prod.id, 'staging'))).toBe('E_CLUSTER_NOT_ACTIVE')
    expect((await f.engine.apply(f.staging.id, 'prod')).current).toBe('prod')
  })

  it('requires deactivations before moving the activation to another profile', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    f.engine.setOptions({ shellProfilePath: f.profile2 })
    expect(await codeOf(f.engine.activate(f.staging.id))).toBe('E_ACTIVE_PROFILE_CHANGED')
    await f.engine.deactivate()
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
    expect(readFileSync(f.profile2, 'utf8')).toBe(f.original)
    const status = await f.engine.activate(f.staging.id)
    expect(status.effective).toBe(true)
    expect(scanBlocks(readFileSync(f.profile2, 'utf8')).blocks).toHaveLength(1)
  })

  it('detects a removed block and refuses apply until reactivation', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    writeFileSync(f.profile, f.original)
    const status = await f.engine.activationStatus(f.prod.id)
    expect(status.effective).toBe(false)
    expect(status.drift).toBe('missing-block')
    expect(await codeOf(f.engine.apply(f.prod.id, 'staging'))).toBe('E_ACTIVATION_DRIFT')
    const repaired = await f.engine.activate(f.prod.id)
    expect(repaired.effective).toBe(true)
    expect((await f.engine.apply(f.prod.id, 'staging')).current).toBe('staging')
  })

  it('rejects a profile changed between the read and the write', async () => {
    const f = makeFixture()
    const before = await f.engine.activationStatus(f.prod.id)
    writeFileSync(f.profile, f.original + '# external\n')
    expect(await codeOf(f.engine.activate(f.prod.id, { snapshot: before.profile!.snapshot }))).toBe('E_STALE_FILE')
    expect(scanBlocks(readFileSync(f.profile, 'utf8')).blocks).toHaveLength(0)
  })

  it('reports the existing KUBECONFIG line', async () => {
    const f = makeFixture()
    const status = await f.engine.activationStatus(f.prod.id)
    expect(status.existingKubeconfigLine).toBe(2)
  })

  it('detects a directory file list change and repairs it by reactivating', async () => {
    const f = makeFixture()
    const configs = join(f.dir, 'configs')
    mkdirSync(configs)
    writeFileSync(join(configs, 'a.yaml'), 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n')
    const cluster = f.store.create({ name: 'directory', kubeconfigPaths: [configs] })
    await f.engine.activate(cluster.id)
    writeFileSync(join(configs, 'b.yaml'), 'apiVersion: v1\nkind: Config\n')
    const drifted = await f.engine.activationStatus(cluster.id)
    expect(drifted.effective).toBe(false)
    expect(drifted.drift).toBe('files-changed')
    expect(await codeOf(f.engine.apply(cluster.id, 'staging'))).toBe('E_ACTIVATION_DRIFT')
    const repaired = await f.engine.activate(cluster.id)
    expect(repaired.effective).toBe(true)
    expect(repaired.files).toEqual([join(configs, 'a.yaml'), join(configs, 'b.yaml')])
  })
})

describe('manual activation', () => {
  it('records the active cluster without touching the profile', async () => {
    const f = makeFixture()
    const status = await f.engine.activate(f.prod.id, { effector: 'manual' })
    expect(status.effective).toBe(true)
    expect(status.effector).toBe('manual')
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
    expect((await f.engine.apply(f.prod.id, 'staging')).current).toBe('staging')
    await f.engine.deactivate()
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
    expect((await f.engine.activationStatus()).active).toBe(false)
  })

  it('refuses manual activation over an unregistered block', async () => {
    const f = makeFixture()
    const block = renderBlock({ files: [f.config], clusterId: 'k-deadbeef', shell: 'zsh', eol: '\n' })
    writeFileSync(f.profile, spliceBlock(f.original, block, '\n'))
    expect(await codeOf(f.engine.activate(f.prod.id, { effector: 'manual' }))).toBe('E_ACTIVATION_DRIFT')
    const cleaned = await f.engine.deactivate()
    expect(cleaned.active).toBe(false)
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })
})

describe('activation guards', () => {
  it('refuses to delete or re-path the active cluster', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    expect(() => f.store.delete(f.prod.id)).toThrow(KubeError)
    expect(() => f.store.update(f.prod.id, { kubeconfigPaths: [f.config2] })).toThrow(KubeError)
    expect(() => f.store.update(f.prod.id, { name: 'prod-renamed' })).not.toThrow()
    await f.engine.deactivate()
    expect(() => f.store.delete(f.prod.id)).not.toThrow()
  })

  it('reports profile unsupported on win32 but allows manual activation', async () => {
    const f = makeFixture()
    const engine = new KubeEngine(f.store, {
      kubectlPath: f.fake.bin,
      backups: new BackupStore(join(f.dir, 'backups-2')),
      home: f.dir,
      shellProfilePath: f.profile,
      profileBackups: join(f.dir, 'profile-backups-2'),
      env: { SHELL: '/bin/zsh' },
      platform: 'win32',
    })
    expect(await codeOf(engine.activate(f.prod.id))).toBe('E_PROFILE_UNSUPPORTED')
    const status = await engine.activate(f.prod.id, { effector: 'manual' })
    expect(status.effective).toBe(true)
  })
})
