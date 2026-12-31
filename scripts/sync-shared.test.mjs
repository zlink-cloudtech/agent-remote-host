#!/usr/bin/env node
'use strict'

/**
 * Tests for scripts/sync-shared.mjs: copy rendering, scoped generation,
 * drift/ignore auditing, and the real repository's manifest/`.gitignore`
 * coverage. Everything except the final coverage assertion runs in a throwaway
 * temp directory; the real working tree is only read.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'

import {
  REPO_ROOT,
  applySync,
  auditIgnored,
  checkSync,
  copyEntries,
  headerFor,
  renderCopy,
  scopeFor,
  scopedEntries,
  stripHeader,
} from './sync-shared.mjs'

const SHARED_SOURCES = [
  'shared/host/dsh-home.ts',
  'shared/host/tool-surface.ts',
  'shared/host/mount-once.ts',
  'shared/host/connection-trust.ts',
  'shared/host/loopback.ts',
  'shared/host/http.ts',
  'shared/client/telemetry.ts',
  'shared/client/remote-panel-contract.ts',
]

const PACKAGE_DIRS = [
  'packages/dsh/dsh-ssh',
  'packages/dsh/dsh-kube',
  'packages/dsh/dsh-remote-panel',
]

/** Create a fixture checkout with every manifest source and an empty shared tree. */
async function makeFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sync-shared-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const source of SHARED_SOURCES) {
    const file = join(root, source)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `export const value = ${JSON.stringify(source)}\n`, 'utf8')
  }
  return root
}

/** Write one package-level `.gitignore` listing every manifest target under that package. */
async function writeIgnore(root, packageDir, targets) {
  const lines = ['node_modules/', 'lib/', '']
  for (const target of targets) {
    const rel = relative(join(root, packageDir), target).split('\\').join('/')
    lines.push(`/${rel}`)
  }
  await writeFile(join(root, packageDir, '.gitignore'), lines.join('\n') + '\n', 'utf8')
}

/** Ignore every fixture target, so a test only has to remove one line to break it. */
async function writeAllIgnores(root) {
  for (const packageDir of PACKAGE_DIRS) {
    const scope = join(root, packageDir)
    await mkdir(scope, { recursive: true })
    await writeIgnore(root, packageDir, scopedEntries(scope, root).map(entry => entry.target))
  }
}

test('renderCopy / stripHeader round-trip and reject a missing header', () => {
  const rendered = renderCopy('export const a = 1\n', 'dsh-home.ts', 'shared/host/dsh-home.ts')
  assert.equal(rendered.split('\n')[0], headerFor('dsh-home.ts', 'shared/host/dsh-home.ts'))
  assert.equal(stripHeader(rendered, 'dsh-home.ts', 'shared/host/dsh-home.ts'), 'export const a = 1\n')
  assert.equal(stripHeader('export const a = 1\n', 'dsh-home.ts', 'shared/host/dsh-home.ts'), undefined)
})

test('copyEntries covers every manifest target exactly once', () => {
  const entries = copyEntries()
  assert.equal(entries.length, 18)
  assert.equal(new Set(entries.map(entry => entry.target)).size, 18)
})

test('applySync writes every copy with a generated header', async t => {
  const root = await makeFixture(t)
  const written = await applySync(root, undefined)
  assert.equal(written, 18)
  for (const entry of copyEntries(root)) {
    const rendered = await readFile(entry.target, 'utf8')
    const source = await readFile(entry.source, 'utf8')
    assert.equal(stripHeader(rendered, entry.file, entry.sourceRel), source)
  }
})

test('applySync is scoped to the current package', async t => {
  const root = await makeFixture(t)
  const sshScope = join(root, 'packages/dsh/dsh-ssh')
  const kubeTarget = join(root, 'packages/dsh/dsh-kube/src/dsh-home.ts')
  await applySync(root, undefined)
  await unlink(kubeTarget)
  const written = await applySync(root, sshScope)
  assert.equal(written, 8)
  await assert.rejects(readFile(kubeTarget, 'utf8'))
})

test('scopeFor maps cwd onto its package directory', () => {
  const root = '/tmp/repo'
  assert.equal(scopeFor(root, root), undefined)
  assert.equal(scopeFor(join(root, 'packages/dsh/dsh-ssh'), root), join(root, 'packages/dsh/dsh-ssh'))
  assert.equal(scopeFor(join(root, 'packages/dsh/dsh-kube/src/client'), root), join(root, 'packages/dsh/dsh-kube'))
  assert.equal(scopeFor('/tmp/elsewhere', root), undefined)
})

test('checkSync reports missing, mangled and drifted copies', async t => {
  const root = await makeFixture(t)
  await applySync(root, undefined)
  assert.deepEqual(await checkSync(root, undefined), [])

  const missing = join(root, 'packages/dsh/dsh-ssh/src/http.ts')
  await unlink(missing)
  assert.deepEqual((await checkSync(root, undefined)).map(entry => [entry.target, entry.reason]), [
    [missing, 'missing'],
  ])

  await applySync(root, undefined)
  const mangled = join(root, 'packages/dsh/dsh-kube/src/loopback.ts')
  await writeFile(mangled, 'export const value = 1\n', 'utf8')
  assert.deepEqual((await checkSync(root, undefined)).map(entry => [entry.target, entry.reason]), [
    [mangled, 'header missing or mangled'],
  ])

  await applySync(root, undefined)
  const drifted = join(root, 'packages/dsh/dsh-remote-panel/src/client/contract.ts')
  await writeFile(drifted, `${headerFor('remote-panel-contract.ts', 'shared/client/remote-panel-contract.ts')}\n// edited\n`, 'utf8')
  assert.deepEqual((await checkSync(root, undefined)).map(entry => [entry.target, entry.reason]), [
    [drifted, 'content drifted from shared source'],
  ])
})

test('auditIgnored flags targets missing from the package .gitignore', async t => {
  const root = await makeFixture(t)
  await writeAllIgnores(root)
  const init = spawnSync('git', ['-C', root, 'init', '-q'], { encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)

  const kubeScope = join(root, 'packages/dsh/dsh-kube')
  const entries = scopedEntries(kubeScope, root)
  assert.equal(entries.length, 8)
  assert.deepEqual(auditIgnored(entries, root), { checked: true, unignored: [] })

  const ignoreFile = join(root, 'packages/dsh/dsh-kube/.gitignore')
  const text = await readFile(ignoreFile, 'utf8')
  await writeFile(ignoreFile, text.replace('/src/loopback.ts\n', ''), 'utf8')
  assert.deepEqual(auditIgnored(entries, root), {
    checked: true,
    unignored: [join(root, 'packages/dsh/dsh-kube/src/loopback.ts')],
  })
})

test('auditIgnored skips a root outside a git checkout', async t => {
  const root = await makeFixture(t)
  const entries = scopedEntries(join(root, 'packages/dsh/dsh-ssh'), root)
  assert.deepEqual(auditIgnored(entries, root), { checked: false, unignored: [] })
})

test('atomic writes leave no temp files behind', async t => {
  const root = await makeFixture(t)
  await applySync(root, undefined)
  for (const entry of copyEntries(root)) {
    const names = await readdir(dirname(entry.target))
    assert.equal(names.some(name => name.includes('.tmp-')), false, `leftover temp file next to ${entry.target}`)
  }
})

test('every manifest target is ignored in this repository', async t => {
  const entries = copyEntries(REPO_ROOT)
  const audit = auditIgnored(entries, REPO_ROOT)
  if (!audit.checked) {
    t.skip('not a git checkout; ignore audit unavailable')
    return
  }
  assert.deepEqual(audit.unignored, [])
})
