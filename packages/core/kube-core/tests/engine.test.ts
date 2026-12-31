/**
 * Engine tests: the merged read, the guarded switch (idempotence, stale guard,
 * missing context, read-back rollback), backups, restore and the per-cluster
 * write queue. Every kubectl call goes to the fake executable.
 */

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupStore } from '../src/backups.ts'
import { KubeEngine } from '../src/engine.ts'
import { ClusterStore, KubeError } from '../src/store.ts'
import { makeFakeKubectl, type FakeKubectl } from './helpers/fake-kubectl.ts'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A merged view document with two contexts, `prod` active. */
const VIEW = {
  'current-context': 'prod',
  contexts: [
    { name: 'prod', context: { cluster: 'sh-prod', user: 'admin', namespace: 'default' } },
    { name: 'staging', context: { cluster: 'sh-stage', user: 'admin' } },
  ],
}

/** A complete engine fixture: temp dir, fake kubectl, store and engine. */
interface Fixture {
  dir: string
  fake: FakeKubectl
  kubeconfig: string
  store: ClusterStore
  engine: KubeEngine
}

/** Build an engine whose kubectl is the fake, with one registered cluster. */
function makeFixture(register = true): Fixture & { clusterId: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-engine-'))
  dirs.push(dir)
  const fake = makeFakeKubectl(join(dir, 'bin'))
  fake.setView(VIEW)
  const kubeconfig = join(dir, 'config')
  writeFileSync(kubeconfig, 'apiVersion: v1\ncurrent-context: prod\nkind: Config\n', { encoding: 'utf8', mode: 0o600 })
  const store = new ClusterStore(join(dir, 'dsh-kube.json'))
  const engine = new KubeEngine(store, {
    dataDir: dir,
    kubectlPath: fake.bin,
    commandTimeoutMs: 10_000,
    backups: new BackupStore(join(dir, 'backups')),
    home: dir,
    env: {},
    stateFile: join(dir, 'dsh-kube.active'),
  })
  const cluster = register ? store.create({ name: 'prod', kubeconfigPaths: [kubeconfig] }) : undefined
  if (cluster !== undefined) {
    // Existing apply/restore tests run against an activated (manual) cluster;
    // activation itself is covered by the activation tests.
    store.setActivation({ clusterId: cluster.id, effector: 'manual', files: [kubeconfig], activatedAt: Date.now() })
  }
  const clusterId = cluster?.id ?? ''
  return { dir, fake, kubeconfig, store, engine, clusterId }
}

/** The stable error code a rejected engine call reports. */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    expect(error).toBeInstanceOf(KubeError)
    return (error as KubeError).code
  }
  throw new Error('expected the call to reject')
}

describe('list', () => {
  it('projects the store without ever running kubectl', () => {
    const { engine, fake, clusterId } = makeFixture()
    const listed = engine.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]!.id).toBe(clusterId)
    expect(listed[0]!.name).toBe('prod')
    expect(listed[0]!.kubeconfigPaths).toHaveLength(1)
    // Never read: no status and no current-context yet.
    expect(listed[0]!.currentContext).toBeUndefined()
    expect(listed[0]!.status).toBeUndefined()
    expect(fake.invocations()).toEqual([])
  })

  it('remembers the last read for the list projection', async () => {
    const { engine, clusterId } = makeFixture()
    await engine.read(clusterId)
    const listed = engine.list()
    expect(listed[0]!.currentContext).toBe('prod')
    expect(listed[0]!.contextCount).toBe(2)
    expect(listed[0]!.status).toEqual({ kind: 'ok' })
    expect(listed[0]!.writeTarget).toBeDefined()
  })
})

describe('read', () => {
  it('reads the merged view, its contexts and the write target', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    const result = await engine.read(clusterId)
    expect(result.current).toBe('prod')
    expect(result.contexts).toEqual([
      { name: 'prod', cluster: 'sh-prod', user: 'admin', namespace: 'default' },
      { name: 'staging', cluster: 'sh-stage', user: 'admin' },
    ])
    // The first merged file is the write target, whichever file declared the key.
    expect(result.writeTarget).toBe(kubeconfig)
    expect(result.snapshot.writeTarget).toBe(kubeconfig)
    expect(result.snapshot.files).toHaveLength(1)
    expect(result.snapshot.files[0]!.path).toBe(kubeconfig)
    expect(result.snapshot.files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(result.warnings).toEqual([])
    expect(result.cluster.currentContext).toBe('prod')
  })

  it('uses the first existing file of a multi-file cluster as the write target', async () => {
    const { engine, store, dir } = makeFixture(false)
    const first = join(dir, 'a.yaml')
    const second = join(dir, 'b.yaml')
    writeFileSync(first, 'apiVersion: v1\nkind: Config\n', 'utf8')
    writeFileSync(second, 'current-context: prod\n', 'utf8')
    const cluster = store.create({ name: 'multi', kubeconfigPaths: [first, second] })
    const result = await engine.read(cluster.id)
    expect(result.writeTarget).toBe(first)
    expect(result.snapshot.files.map(file => file.path)).toEqual([first, second])
  })

  it('reports a cluster whose paths resolve to nothing', async () => {
    const { engine, store, dir } = makeFixture(false)
    const cluster = store.create({ name: 'empty', kubeconfigPaths: [join(dir, 'missing.yaml')] })
    expect(await codeOf(engine.read(cluster.id))).toBe('E_NO_KUBECONFIG')
    // The failure is remembered for the list projection.
    expect(engine.list()[0]!.status).toMatchObject({ kind: 'error', code: 'E_NO_KUBECONFIG' })
  })

  it('passes kubectl stderr through when the kubeconfig does not parse', async () => {
    const { engine, clusterId, fake } = makeFixture()
    fake.fail(1, 'error: error loading config file: yaml: line 3: bad indent')
    const error = await engine.read(clusterId).catch(caught => caught)
    expect((error as KubeError).code).toBe('E_KUBECONFIG_UNREADABLE')
    expect((error as Error).message).toContain('bad indent')
  })

  it('reports a kubectl that cannot be resolved', async () => {
    const { store, dir } = makeFixture(false)
    const cluster = store.create({ name: 'x', kubeconfigPaths: [join(dir, 'config')] })
    const engine = new KubeEngine(store, { dataDir: dir, kubectlPath: join(dir, 'no-such-kubectl'), env: {}, stateFile: join(dir, 'dsh-kube.active') })
    const error = await engine.read(cluster.id).catch(caught => caught)
    expect((error as KubeError).code).toBe('E_KUBECTL_NOT_FOUND')
    expect((error as Error).message).toContain('kubectlPath')
  })

  it('rejects an unregistered cluster', async () => {
    const { engine } = makeFixture()
    expect(await codeOf(engine.read('k-deadbeef'))).toBe('E_CLUSTER_REMOVED')
  })

  it('runs six concurrent reads without deadlocking the four-slot limit', async () => {
    const { engine, store, dir } = makeFixture(false)
    const ids = [0, 1, 2, 3, 4, 5].map(index => {
      const path = join(dir, `c${index}.yaml`)
      writeFileSync(path, 'current-context: prod\n', 'utf8')
      return store.create({ name: `cluster-${index}`, kubeconfigPaths: [path] }).id
    })
    const results = await Promise.all(ids.map(id => engine.read(id)))
    expect(results.map(result => result.current)).toEqual(Array.from({ length: 6 }, () => 'prod'))
  })
})

describe('apply', () => {
  it('backs up, rewrites the line and verifies the read-back', async () => {
    const { engine, clusterId, kubeconfig, fake } = makeFixture()
    const read = await engine.read(clusterId)
    const result = await engine.apply(clusterId, 'staging', read.snapshot)
    expect(result.previous).toBe('prod')
    expect(result.current).toBe('staging')
    expect(result.backupId).toMatch(/\.yaml$/)
    expect(readFileSync(kubeconfig, 'utf8')).toBe('apiVersion: v1\ncurrent-context: staging\nkind: Config\n')
    // The backup kept the pre-switch bytes, owner-only.
    const backups = await engine.backupsOf(clusterId)
    expect(backups).toHaveLength(1)
    expect(backups[0]!.id).toBe(result.backupId)
    expect(backups[0]!.currentContext).toBe('prod')
    // The cached read is invalidated: the file is the truth, not the cache.
    expect(engine.list()[0]!.currentContext).toBeUndefined()
    // Read-back really went through kubectl against the merged view.
    expect(fake.invocations().some(line => line.includes('config current-context'))).toBe(true)
  })

  it('is idempotent when the target is already current', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    const before = readFileSync(kubeconfig, 'utf8')
    const result = await engine.apply(clusterId, 'prod')
    expect(result).toEqual({ previous: 'prod', current: 'prod', backupId: '' })
    expect(readFileSync(kubeconfig, 'utf8')).toBe(before)
    expect(await engine.backupsOf(clusterId)).toEqual([])
  })

  it('refuses to overwrite a file changed after the read', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    const read = await engine.read(clusterId)
    // The user edits the kubeconfig in their terminal after the panel read it.
    writeFileSync(kubeconfig, 'apiVersion: v1\ncurrent-context: prod\n# added by hand\n', 'utf8')
    expect(await codeOf(engine.apply(clusterId, 'staging', read.snapshot))).toBe('E_STALE_FILE')
    expect(readFileSync(kubeconfig, 'utf8')).toContain('# added by hand')
    expect(readFileSync(kubeconfig, 'utf8')).not.toContain('staging')
  })

  it('rejects a context that is not in the merged view', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    expect(await codeOf(engine.apply(clusterId, 'does-not-exist'))).toBe('E_CONTEXT_NOT_FOUND')
    expect(readFileSync(kubeconfig, 'utf8')).toContain('current-context: prod')
    expect(await engine.backupsOf(clusterId)).toEqual([])
  })

  it('rolls the backup back when the merged view reports another context', async () => {
    const { engine, clusterId, kubeconfig, fake } = makeFixture()
    const original = readFileSync(kubeconfig, 'utf8')
    // The staged-file validation passes, but the merged view disagrees.
    fake.setMergedCurrent('someone-else')
    const error = await engine.apply(clusterId, 'staging').catch(caught => caught)
    expect((error as KubeError).code).toBe('E_APPLY_FAILED')
    expect((error as Error).message).toContain('read-back mismatch')
    expect(readFileSync(kubeconfig, 'utf8')).toBe(original)
    // The backup is kept for the user to inspect or restore.
    expect(await engine.backupsOf(clusterId)).toHaveLength(1)
  })

  it('serializes two writes to the same cluster', async () => {
    const { engine, clusterId, kubeconfig, fake } = makeFixture()
    // Derive the merged view from the file, so the second write sees what the
    // first one actually left behind.
    fake.clearView()
    fake.setContexts(['prod', 'staging'])
    await Promise.all([
      engine.apply(clusterId, 'staging'),
      engine.apply(clusterId, 'prod'),
    ])
    // The queue keeps the submission order: the second write wins.
    expect(readFileSync(kubeconfig, 'utf8')).toContain('current-context: prod')
    expect(await engine.backupsOf(clusterId)).toHaveLength(2)
  })

  it('reports drift when the active cluster\'s kubeconfig disappears', async () => {
    const { engine, clusterId, dir, store } = makeFixture()
    const cluster = store.create({ name: 'broken', kubeconfigPaths: [join(dir, 'config')] })
    void clusterId
    store.setActivation({ clusterId: cluster.id, effector: 'manual', files: [join(dir, 'config')], activatedAt: Date.now() })
    rmSync(join(dir, 'config'))
    // The activation is only effective while the resolved files still match the record.
    expect(await codeOf(engine.apply(cluster.id, 'staging'))).toBe('E_ACTIVATION_DRIFT')
  })
})

describe('restore', () => {
  it('puts the previous file back and verifies the read-back', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    const original = readFileSync(kubeconfig, 'utf8')
    const applied = await engine.apply(clusterId, 'staging')
    expect(readFileSync(kubeconfig, 'utf8')).not.toBe(original)
    const restored = await engine.restore(clusterId)
    expect(restored.current).toBe('prod')
    expect(readFileSync(kubeconfig, 'utf8')).toBe(original)
    // The undo point is not consumed silently.
    expect((await engine.backupsOf(clusterId)).some(entry => entry.id === applied.backupId)).toBe(true)
  })

  it('restores a named backup', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    const first = await engine.apply(clusterId, 'staging')
    const second = await engine.apply(clusterId, 'prod')
    expect(first.backupId).not.toBe(second.backupId)
    const restored = await engine.restore(clusterId, first.backupId)
    expect(restored.current).toBe('prod')
    expect(readFileSync(kubeconfig, 'utf8')).toContain('current-context: prod')
  })

  it('reports the absence of any backup', async () => {
    const { engine, clusterId } = makeFixture()
    expect(await codeOf(engine.restore(clusterId))).toBe('E_RESTORE_FAILED')
  })

  it('rejects a backup id that is not a backup of the cluster', async () => {
    const { engine, clusterId } = makeFixture()
    await engine.apply(clusterId, 'staging')
    expect(await codeOf(engine.restore(clusterId, '../../etc/passwd'))).toBe('E_INVALID_INPUT')
  })

  it('applies the lost-update guard', async () => {
    const { engine, clusterId, kubeconfig } = makeFixture()
    await engine.apply(clusterId, 'staging')
    const read = await engine.read(clusterId)
    writeFileSync(kubeconfig, 'current-context: external\n', 'utf8')
    expect(await codeOf(engine.restore(clusterId, undefined, read.snapshot))).toBe('E_STALE_FILE')
    expect(readFileSync(kubeconfig, 'utf8')).toBe('current-context: external\n')
  })
})

describe('useContext / backupsOf', () => {
  it('forwards a switch for the service face without a snapshot', async () => {
    const { engine, clusterId } = makeFixture()
    const result = await engine.useContext(clusterId, 'staging')
    expect(result).toEqual({ previous: 'prod', current: 'staging' })
  })

  it('lists backups for a registered cluster only', async () => {
    const { engine, clusterId } = makeFixture()
    expect(await engine.backupsOf(clusterId)).toEqual([])
    expect(await codeOf(engine.backupsOf('k-deadbeef'))).toBe('E_CLUSTER_REMOVED')
  })
})

describe('backup permissions', () => {
  it('keeps backups and their directory owner-only', async () => {
    const { engine, clusterId, dir } = makeFixture()
    const applied = await engine.apply(clusterId, 'staging')
    const dirPath = join(dir, 'backups', clusterId)
    expect(statSync(dirPath).mode & 0o777).toBe(0o700)
    expect(statSync(join(dirPath, applied.backupId)).mode & 0o777).toBe(0o600)
  })
})