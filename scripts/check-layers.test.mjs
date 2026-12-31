/**
 * Tests for the layer guard (check-layers.mjs).
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { REPO_ROOT, checkLayers, importSpecifiers } from './check-layers.mjs'

/** A clean three-layer fixture: path -> manifest, plus source files. */
function baseSpec() {
  return {
    'core/remote-core': { manifest: { name: '@zlink-cloudtech/remote-core' }, files: { 'src/index.ts': "import { join } from 'node:path'\n" } },
    'core/ssh-core': {
      manifest: { name: '@zlink-cloudtech/ssh-core', dependencies: { '@zlink-cloudtech/remote-core': 'workspace:^', ssh2: '^1' } },
      files: { 'src/index.ts': "import { Client } from 'ssh2'\nimport { expandHome } from '@zlink-cloudtech/remote-core'\n", 'tests/helpers/server.ts': 'export const x = 1\n' },
    },
    'core/kube-core': { manifest: { name: '@zlink-cloudtech/kube-core', dependencies: { '@zlink-cloudtech/remote-core': 'workspace:^' } }, files: { 'src/index.ts': "export * from './store.ts'\n" } },
    'dsh/dsh-ssh': {
      manifest: { name: '@zlink-cloudtech/dsh-ssh', dependencies: { '@zlink-cloudtech/ssh-core': 'workspace:^' }, devDependencies: { '@deepseek-ai/dsh-tools': '^0' } },
      files: {
        'src/index.ts': "import { defineTool } from '@deepseek-ai/dsh-tools'\nimport { SshEngine } from '@zlink-cloudtech/ssh-core'\n",
        'tests/a.test.ts': "import { x } from '../../../core/ssh-core/tests/helpers/server.ts'\n",
      },
    },
    'dsh/dsh-kube': { manifest: { name: '@zlink-cloudtech/dsh-kube', dependencies: { '@zlink-cloudtech/kube-core': 'workspace:^' } }, files: {} },
    'dsh/dsh-remote': { manifest: { name: '@zlink-cloudtech/dsh-remote', dependencies: { '@zlink-cloudtech/dsh-ssh': 'workspace:^', '@zlink-cloudtech/dsh-kube': 'workspace:^' } }, files: {} },
    'cli/remote-host': {
      manifest: { name: '@zlink-cloudtech/remote-host', dependencies: { '@zlink-cloudtech/ssh-core': 'workspace:^', '@zlink-cloudtech/kube-core': 'workspace:^' } },
      files: { 'src/bin.ts': "import { SshEngine } from '@zlink-cloudtech/ssh-core'\nconst k = await import('@zlink-cloudtech/kube-core')\n" },
    },
  }
}

async function inspectSpec(t, mutate) {
  const spec = structuredClone(baseSpec())
  if (mutate !== undefined) mutate(spec)
  const root = await mkdtemp(join(tmpdir(), 'check-layers-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [dir, { manifest, files }] of Object.entries(spec)) {
    const base = join(root, 'packages', dir)
    await mkdir(base, { recursive: true })
    await writeFile(join(base, 'package.json'), JSON.stringify(manifest))
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(base, file)), { recursive: true })
      await writeFile(join(base, file), text)
    }
  }
  return checkLayers(root)
}

function assertFails(result, pattern) {
  assert.equal(result.ok, false)
  assert.ok(result.failures.some(failure => pattern.test(failure)), `no failure matched ${pattern}: ${JSON.stringify(result.failures)}`)
}

test('a clean layered workspace passes', async t => {
  const result = await inspectSpec(t)
  assert.deepEqual(result.failures, [])
  assert.equal(result.packages.length, 7)
})

test('the repository itself follows the layer rules', async () => {
  const result = await checkLayers(REPO_ROOT)
  assert.deepEqual(result.failures, [])
})

test('a core depending on the DSH SDK fails, in the manifest and in source', async t => {
  assertFails(await inspectSpec(t, spec => { spec['core/ssh-core'].manifest.devDependencies = { '@deepseek-ai/dsh-tools': '^0' } }), /ssh-core: devDependencies @deepseek-ai\/dsh-tools: a core package must not depend on the DSH SDK/)
  assertFails(await inspectSpec(t, spec => { spec['core/kube-core'].files['src/x.ts'] = "import type { Context } from '@deepseek-ai/cordis'\n" }), /kube-core\/src\/x\.ts: '@deepseek-ai\/cordis': a core package must not depend on the DSH SDK/)
})

test('capability cores must not depend on each other', async t => {
  assertFails(await inspectSpec(t, spec => { spec['core/kube-core'].manifest.dependencies['@zlink-cloudtech/ssh-core'] = 'workspace:^' }), /capability cores must not depend on each other/)
})

test('a core must not depend on an app package', async t => {
  assertFails(await inspectSpec(t, spec => { spec['core/ssh-core'].files['src/y.ts'] = "import { apply } from '@zlink-cloudtech/dsh-ssh'\n" }), /must not depend on the dsh app layer/)
})

test('a CLI app must not reach DSH packages', async t => {
  assertFails(await inspectSpec(t, spec => { spec['cli/remote-host'].manifest.dependencies['@zlink-cloudtech/dsh-ssh'] = 'workspace:^' }), /CLI app may depend on core packages only/)
  assertFails(await inspectSpec(t, spec => { spec['cli/remote-host'].files['src/z.ts'] = "export { x } from '@deepseek-ai/dsh-llm'\n" }), /CLI app must not depend on the DSH SDK/)
})

test('DSH capability plugins must not depend on each other, but the aggregate may list them', async t => {
  assertFails(await inspectSpec(t, spec => { spec['dsh/dsh-kube'].manifest.dependencies['@zlink-cloudtech/dsh-ssh'] = 'workspace:^' }), /DSH capability plugins must not depend on each other/)
})

test('relative imports may not leave the package, except to core test helpers from tests', async t => {
  assertFails(await inspectSpec(t, spec => { spec['dsh/dsh-ssh'].files['src/deep.ts'] = "import { SshEngine } from '../../../core/ssh-core/src/engine.ts'\n" }), /relative import leaves the package \(packages\/core\/ssh-core\/src\/engine\.ts\)/)
  assertFails(await inspectSpec(t, spec => { spec['dsh/dsh-ssh'].files['src/helper.ts'] = "import { x } from '../../../core/ssh-core/tests/helpers/server.ts'\n" }), /relative import leaves the package/)
})

test('importSpecifiers finds static, dynamic, re-export and require forms', () => {
  const text = [
    "import a from 'a'",
    "import type { B } from '@s/b/sub'",
    "export * from './c.ts'",
    "const d = await import('d')",
    "const e = require('e')",
    "import 'side-effect'",
  ].join('\n')
  assert.deepEqual(importSpecifiers(text), ['a', '@s/b/sub', './c.ts', 'd', 'e', 'side-effect'])
})
