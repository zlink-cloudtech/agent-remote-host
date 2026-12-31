/**
 * Activation tests: the Host-env and state-file projections, drift, legacy
 * shell-profile records, the one-time shell hook, and the store guards that
 * keep an active cluster from being removed or re-pathed.
 *
 * Every profile and kubeconfig lives in a temp directory; the real home and
 * the real process.env are never touched (tests pass their own env object).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupStore } from '../src/backups.ts'
import { KubeEngine } from '../src/engine.ts'
import { ClusterStore, KubeError } from '../src/store.ts'
import { HOOK_START, renderBlock, scanBlocks, spliceBlock } from '../src/profile.ts'
import { makeFakeKubectl, type FakeKubectl } from './helpers/fake-kubectl.ts'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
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
  original: string
  prod: { id: string }
  staging: { id: string }
  config: string
  config2: string
  stateFile: string
  env: NodeJS.ProcessEnv
}

interface FixtureOptions {
  shellProfilePath?: string
  exportToHost?: boolean
}

function makeFixture(options: FixtureOptions = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-activation-'))
  dirs.push(dir)
  const fake = makeFakeKubectl(join(dir, 'bin'))
  fake.setView(VIEW)
  const config = join(dir, 'config')
  const config2 = join(dir, 'config2')
  writeFileSync(config, 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n', { mode: 0o600 })
  writeFileSync(config2, 'apiVersion: v1\ncurrent-context: staging\nkind: Config\n', { mode: 0o600 })
  const profile = join(dir, '.zshrc')
  const original = 'export FOO=1\nexport KUBECONFIG=/old\n'
  writeFileSync(profile, original, { mode: 0o640 })
  const store = new ClusterStore(join(dir, 'dsh-kube.json'))
  const stateFile = join(dir, 'dsh-kube.active')
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh' }
  const engine = new KubeEngine(store, {
    dataDir: dir,
    kubectlPath: fake.bin,
    backups: new BackupStore(join(dir, 'backups')),
    home: dir,
    shellProfilePath: options.shellProfilePath ?? profile,
    profileBackups: join(dir, 'profile-backups'),
    env,
    platform: 'darwin',
    stateFile,
    exportToHost: options.exportToHost ?? true,
  })
  const prod = store.create({ name: 'prod', kubeconfigPaths: [config] })
  const staging = store.create({ name: 'staging', kubeconfigPaths: [config2] })
  return { dir, fake, store, engine, profile, original, prod, staging, config, config2, stateFile, env }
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

describe('host environment activation', () => {
  it('writes the state file, records the activation and sets the Host env without touching the shell profile', async () => {
    const f = makeFixture()
    const status = await f.engine.activate(f.prod.id)
    expect(status.active).toBe(true)
    expect(status.effective).toBe(true)
    expect(status.clusterId).toBe(f.prod.id)
    expect(status.effector).toBe('manual')
    expect(status.files).toEqual([f.config])
    expect(status.hostEnv).toEqual({ enabled: true, applied: true })
    expect(f.env.KUBECONFIG).toBe(f.config)
    expect(readFileSync(f.stateFile, 'utf8')).toBe(f.config + '\n')
    expect(statSync(f.stateFile).mode & 0o777).toBe(0o600)
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)

    const applied = await f.engine.apply(f.prod.id, 'staging')
    expect(applied.current).toBe('staging')
    expect(readFileSync(f.config, 'utf8')).toContain('current-context: staging')
  })

  it('switches activation to another cluster by replacing state and Host env', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    const status = await f.engine.activate(f.staging.id)
    expect(status.clusterId).toBe(f.staging.id)
    expect(f.env.KUBECONFIG).toBe(f.config2)
    expect(readFileSync(f.stateFile, 'utf8')).toBe(f.config2 + '\n')
    expect(await codeOf(f.engine.apply(f.prod.id, 'staging'))).toBe('E_CLUSTER_NOT_ACTIVE')
    expect((await f.engine.apply(f.staging.id, 'prod')).current).toBe('prod')
  })

  it('deactivate clears the state file and restores the original Host env', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    const status = await f.engine.deactivate()
    expect(status.active).toBe(false)
    expect(f.env.KUBECONFIG).toBeUndefined()
    expect(existsSync(f.stateFile)).toBe(false)
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })

  it('deactivate restores a pre-existing Host KUBECONFIG', async () => {
    const f = makeFixture()
    f.env.KUBECONFIG = '/original'
    await f.engine.activate(f.prod.id)
    expect(f.env.KUBECONFIG).toBe(f.config)
    await f.engine.deactivate()
    expect(f.env.KUBECONFIG).toBe('/original')
  })

  it('does not overwrite a KUBECONFIG changed by someone else', async () => {
    const f = makeFixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await f.engine.activate(f.prod.id)
    f.env.KUBECONFIG = '/manual'
    await f.engine.deactivate()
    expect(f.env.KUBECONFIG).toBe('/manual')
    expect(warn).toHaveBeenCalled()
  })

  it('exportToHost off writes only the state file, and syncProjection applies or restores on toggle', async () => {
    const f = makeFixture({ exportToHost: false })
    const status = await f.engine.activate(f.prod.id)
    expect(status.hostEnv).toEqual({ enabled: false, applied: false })
    expect(f.env.KUBECONFIG).toBeUndefined()
    expect(readFileSync(f.stateFile, 'utf8')).toBe(f.config + '\n')

    f.engine.setOptions({ exportToHost: true })
    await f.engine.syncProjection()
    expect(f.env.KUBECONFIG).toBe(f.config)

    f.engine.setOptions({ exportToHost: false })
    await f.engine.syncProjection()
    expect(f.env.KUBECONFIG).toBeUndefined()
  })

  it('syncProjection re-derives state and Host env after a DSH restart', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    const env: NodeJS.ProcessEnv = {}
    const restarted = new KubeEngine(f.store, {
      dataDir: f.dir,
      exportToHost: true,
      kubectlPath: f.fake.bin,
      backups: new BackupStore(join(f.dir, 'backups')),
      home: f.dir,
      shellProfilePath: f.profile,
      profileBackups: join(f.dir, 'profile-backups'),
      env,
      platform: 'darwin',
      stateFile: f.stateFile,
    })
    await restarted.syncProjection()
    expect(env.KUBECONFIG).toBe(f.config)
    expect(readFileSync(f.stateFile, 'utf8')).toBe(f.config + '\n')
  })

  it('syncProjection without a record clears the state file and restores the env', async () => {
    const f = makeFixture()
    f.env.KUBECONFIG = '/original'
    writeFileSync(f.stateFile, '/stale\n')
    await f.engine.syncProjection()
    expect(existsSync(f.stateFile)).toBe(false)
    expect(f.env.KUBECONFIG).toBe('/original')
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
    expect(f.env.KUBECONFIG).toBe(join(configs, 'a.yaml') + ':' + join(configs, 'b.yaml'))
  })

  it('reports a cluster-missing drift when the active cluster disappears from the store', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    const raw = JSON.parse(readFileSync(f.store.path, 'utf8')) as { clusters: Array<{ id: string }> }
    raw.clusters = raw.clusters.filter(cluster => cluster.id !== f.prod.id)
    writeFileSync(f.store.path, JSON.stringify(raw, null, 2) + '\n')
    const status = await f.engine.activationStatus()
    expect(status.active).toBe(true)
    expect(status.effective).toBe(false)
    expect(status.drift).toBe('cluster-missing')
  })

  it('rejects activating a cluster whose files cannot be resolved', async () => {
    const f = makeFixture()
    const broken = f.store.create({ name: 'broken', kubeconfigPaths: [join(f.dir, 'missing.yaml')] })
    expect(await codeOf(f.engine.activate(broken.id))).toBe('E_NO_KUBECONFIG')
    expect(f.env.KUBECONFIG).toBeUndefined()
  })

  it('ignores the legacy effector argument and always records a manual activation', async () => {
    const f = makeFixture()
    const status = await f.engine.activate(f.prod.id, { effector: 'shell-profile' })
    expect(status.effector).toBe('manual')
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })
})

describe('legacy shell-profile records', () => {
  function legacy(f: Fixture, id: string): void {
    const block = renderBlock({ files: [f.config], clusterId: id, shell: 'zsh', eol: '\n' })
    writeFileSync(f.profile, spliceBlock(f.original, block, '\n'))
    f.store.setActivation({
      clusterId: id,
      effector: 'shell-profile',
      files: [f.config],
      profilePath: f.profile,
      shell: 'zsh',
      activatedAt: Date.now(),
    })
  }

  it('reports the legacy block and removes it on deactivate with its snapshot', async () => {
    const f = makeFixture()
    legacy(f, f.prod.id)
    const status = await f.engine.activationStatus(f.prod.id)
    expect(status.effective).toBe(true)
    expect(status.legacy?.path).toBe(f.profile)
    expect(status.legacy?.snapshot).toBeDefined()
    const deactivated = await f.engine.deactivate(status.legacy!.snapshot)
    expect(deactivated.active).toBe(false)
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })

  it('refuses a stale legacy snapshot', async () => {
    const f = makeFixture()
    legacy(f, f.prod.id)
    const status = await f.engine.activationStatus(f.prod.id)
    writeFileSync(f.profile, readFileSync(f.profile, 'utf8') + '# external\n')
    expect(await codeOf(f.engine.deactivate(status.legacy!.snapshot))).toBe('E_STALE_FILE')
    expect(scanBlocks(readFileSync(f.profile, 'utf8')).blocks).toHaveLength(1)
  })

  it('migrates the legacy export block to the shell hook when a legacy snapshot is given', async () => {
    const f = makeFixture()
    legacy(f, f.prod.id)
    f.engine.setOptions({ shellProfilePath: join(f.dir, '.zshenv') })
    const before = await f.engine.activationStatus(f.prod.id)
    const after = await f.engine.installHook(undefined, before.legacy!.snapshot)
    expect(after.hook.state).toBe('installed')
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
    expect(readFileSync(join(f.dir, '.zshenv'), 'utf8')).toContain(HOOK_START)
  })

  it('refuses to delete or re-path the active cluster', async () => {
    const f = makeFixture()
    await f.engine.activate(f.prod.id)
    expect(() => f.store.delete(f.prod.id)).toThrow(KubeError)
    expect(() => f.store.update(f.prod.id, { kubeconfigPaths: [f.config2] })).toThrow(KubeError)
    expect(() => f.store.update(f.prod.id, { name: 'prod-renamed' })).not.toThrow()
    await f.engine.deactivate()
    expect(() => f.store.delete(f.prod.id)).not.toThrow()
  })
})

describe('shell hook', () => {
  it('creates the zsh .zshenv hook when the file does not exist', async () => {
    const f = makeFixture({ shellProfilePath: '' })
    const before = await f.engine.activationStatus(f.prod.id)
    expect(before.hook.state).toBe('missing')
    expect(before.hook.path).toBe(join(f.dir, '.zshenv'))
    expect(before.hook.exists).toBe(false)
    expect(before.hook.writable).toBe(true)

    const after = await f.engine.installHook(before.hook.snapshot)
    expect(after.hook.state).toBe('installed')
    const path = join(f.dir, '.zshenv')
    expect(readFileSync(path, 'utf8')).toContain(HOOK_START)
    expect(statSync(path).mode & 0o777).toBe(0o644)
  })

  it('installs into bashrc or fish config.fish depending on the shell', async () => {
    const f = makeFixture({ shellProfilePath: '' })
    const bash = new KubeEngine(f.store, {
      dataDir: f.dir,
      kubectlPath: f.fake.bin,
      backups: new BackupStore(join(f.dir, 'backups-b')),
      home: f.dir,
      profileBackups: join(f.dir, 'profile-backups-b'),
      env: { SHELL: '/bin/bash' },
      platform: 'darwin',
      stateFile: f.stateFile,
    })
    const bashStatus = await bash.activationStatus()
    expect(bashStatus.hook.path).toBe(join(f.dir, '.bashrc'))
    const fish = new KubeEngine(f.store, {
      dataDir: f.dir,
      kubectlPath: f.fake.bin,
      backups: new BackupStore(join(f.dir, 'backups-f')),
      home: f.dir,
      profileBackups: join(f.dir, 'profile-backups-f'),
      env: { SHELL: '/usr/bin/fish' },
      platform: 'darwin',
      stateFile: f.stateFile,
    })
    const fishStatus = await fish.activationStatus()
    expect(fishStatus.hook.path).toBe(join(f.dir, '.config', 'fish', 'config.fish'))
  })

  it('is idempotent, reports outdated blocks and updates them', async () => {
    const f = makeFixture()
    const first = await f.engine.activationStatus()
    const installed = await f.engine.installHook(first.hook.snapshot)
    expect(installed.hook.state).toBe('installed')
    const text = readFileSync(f.profile, 'utf8')
    const again = await f.engine.installHook(installed.hook.snapshot)
    expect(again.hook.state).toBe('installed')
    expect(readFileSync(f.profile, 'utf8')).toBe(text)

    writeFileSync(f.profile, text.replace('__dsh_kube_sync()', '__dsh_kube_sync ()'))
    const outdated = await f.engine.activationStatus()
    expect(outdated.hook.state).toBe('outdated')
    const updated = await f.engine.installHook(outdated.hook.snapshot)
    expect(updated.hook.state).toBe('installed')
  })

  it('rejects a stale hook snapshot and an ambiguous hook block', async () => {
    const f = makeFixture()
    const before = await f.engine.activationStatus()
    writeFileSync(f.profile, f.original + '# external\n')
    expect(await codeOf(f.engine.installHook(before.hook.snapshot))).toBe('E_STALE_FILE')

    const block = `${HOOK_START}\n# junk\n# <<< dsh-kube hook (v1) <<<\n`
    writeFileSync(f.profile, f.original + block + block)
    const ambiguous = await f.engine.activationStatus()
    expect(ambiguous.hook.state).toBe('ambiguous')
    expect(await codeOf(f.engine.installHook(ambiguous.hook.snapshot))).toBe('E_PROFILE_AMBIGUOUS')
  })

  it('uninstalls the hook block and leaves the rest of the file untouched', async () => {
    const f = makeFixture()
    const before = await f.engine.activationStatus()
    const installed = await f.engine.installHook(before.hook.snapshot)
    expect(installed.hook.state).toBe('installed')
    const removed = await f.engine.uninstallHook(installed.hook.snapshot)
    expect(removed.hook.state).toBe('missing')
    expect(readFileSync(f.profile, 'utf8')).toBe(f.original)
  })

  it('reports the pre-existing KUBECONFIG line and keeps it when the hook is installed', async () => {
    const f = makeFixture()
    const status = await f.engine.activationStatus()
    expect(status.hook.existingKubeconfigLine).toBe(2)
    const installed = await f.engine.installHook(status.hook.snapshot)
    expect(installed.hook.existingKubeconfigLine).toBe(2)
    expect(installed.hook.preview).toContain(HOOK_START)
  })

  it('is unsupported on win32', async () => {
    const f = makeFixture()
    const engine = new KubeEngine(f.store, {
      dataDir: f.dir,
      kubectlPath: f.fake.bin,
      backups: new BackupStore(join(f.dir, 'backups-w')),
      home: f.dir,
      shellProfilePath: f.profile,
      profileBackups: join(f.dir, 'profile-backups-w'),
      env: { SHELL: '/bin/zsh' },
      platform: 'win32',
      stateFile: f.stateFile,
    })
    const status = await engine.activationStatus()
    expect(status.hook.state).toBe('unsupported')
    expect(await codeOf(engine.installHook())).toBe('E_PROFILE_UNSUPPORTED')
  })
})