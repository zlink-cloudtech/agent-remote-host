#!/usr/bin/env node
'use strict'

/**
 * Tests for scripts/version.mjs: the consistency check, the surgical manifest
 * rewrite, and the release flow (dry run, --no-git, commit + annotated tag).
 * Everything runs in a throwaway temp directory; the real repository is never
 * touched and no tag is ever created here.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  REPO_ROOT,
  checkVersions,
  computeNext,
  readVersionFile,
  release,
  rewriteManifestVersion,
} from './version.mjs'

const SCRIPT = join(REPO_ROOT, 'scripts', 'version.mjs')

function manifestText(name, version) {
  return [
    '{',
    `  "name": ${JSON.stringify(name)},`,
    `  "version": ${JSON.stringify(version)},`,
    '  "private": true,',
    '  "files": [',
    '    "lib/**/*.js",',
    '    "src"',
    '  ],',
    '  "license": "MIT"',
    '}',
    '',
  ].join('\n')
}

async function makeRepo(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-version-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const version = options.version ?? '1.2.3'
  if (options.versionFile !== null) {
    await writeFile(join(root, 'VERSION'), `${options.versionFile ?? version}\n`, 'utf8')
  }
  await writeFile(join(root, 'package.json'), manifestText('fixture-root', options.rootVersion ?? version), 'utf8')
  const packages = options.packages ?? { 'core/a': version, 'dsh/b': version }
  for (const [name, packageVersion] of Object.entries(packages)) {
    await mkdir(join(root, 'packages', name), { recursive: true })
    await writeFile(join(root, 'packages', name, 'package.json'), manifestText(`fixture-${name.replace('/', '-')}`, packageVersion), 'utf8')
  }
  return root
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`)
  return (result.stdout ?? '').trim()
}

async function initGitRepo(root) {
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Version Test'])
  git(root, ['config', 'user.email', 'version-test@example.com'])
  git(root, ['add', '--', 'VERSION', 'package.json', 'packages'])
  git(root, ['commit', '-q', '-m', 'chore: initial fixture'])
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
}

test('check passes when VERSION and every manifest agree', async t => {
  const root = await makeRepo(t)
  const result = await checkVersions(root)
  assert.equal(result.ok, true)
  assert.equal(result.expected, '1.2.3')
  assert.equal(result.manifests.length, 3)
  assert.deepEqual(result.mismatches, [])
})

test('check names only the drifted manifest', async t => {
  const root = await makeRepo(t, { packages: { 'core/a': '1.2.3', 'dsh/b': '1.2.2' } })
  const result = await checkVersions(root)
  assert.equal(result.ok, false)
  assert.deepEqual(result.mismatches.map(item => item.path), [join('packages', 'dsh', 'b', 'package.json')])
  assert.equal(result.mismatches[0].version, '1.2.2')
  assert.equal(result.mismatches[0].expected, '1.2.3')
})

test('check catches a drifted root manifest', async t => {
  const root = await makeRepo(t, { rootVersion: '9.9.9' })
  const result = await checkVersions(root)
  assert.equal(result.ok, false)
  assert.deepEqual(result.mismatches.map(item => item.path), ['package.json'])
})

test('a package directory without package.json is skipped', async t => {
  const root = await makeRepo(t)
  await mkdir(join(root, 'packages', 'dsh', 'empty'), { recursive: true })
  const result = await checkVersions(root)
  assert.equal(result.ok, true)
  assert.equal(result.manifests.length, 3)
})

test('a checkout without packages/ still checks the root manifest', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-version-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'VERSION'), '1.2.3\n', 'utf8')
  await writeFile(join(root, 'package.json'), manifestText('fixture-root', '1.2.3'), 'utf8')
  const result = await checkVersions(root)
  assert.equal(result.ok, true)
  assert.equal(result.manifests.length, 1)
})

test('a missing VERSION file is reported clearly', async t => {
  const root = await makeRepo(t, { versionFile: null })
  await assert.rejects(readVersionFile(root), error => {
    assert.equal(error.code, 'E_NO_VERSION_FILE')
    assert.match(error.message, /VERSION file not found/)
    return true
  })
})

test('VERSION rejects anything but a strict x.y.z', async t => {
  for (const invalid of ['1.2', 'v1.2.3', '01.2.3', '1.2.3-beta.1', '1.2.3+build', '', '1.2.3.4']) {
    const root = await makeRepo(t, { versionFile: invalid })
    await assert.rejects(readVersionFile(root), error => {
      assert.equal(error.code, 'E_VERSION_FORMAT', `expected a format error for ${JSON.stringify(invalid)}`)
      return true
    })
  }
})

test('computeNext bumps patch, minor and major', () => {
  assert.equal(computeNext('1.2.3', 'patch'), '1.2.4')
  assert.equal(computeNext('1.2.3', 'minor'), '1.3.0')
  assert.equal(computeNext('1.2.3', 'major'), '2.0.0')
  assert.equal(computeNext('0.5.0', 'minor'), '0.6.0')
  assert.equal(computeNext('1.2.3', '2.0.0'), '2.0.0')
  assert.equal(computeNext('1.2.3', ' PATCH '), '1.2.4')
})

test('computeNext refuses equal, lower and malformed targets', () => {
  for (const [target, code] of [
    ['1.2.3', 'E_NOT_BUMP'],
    ['1.2.2', 'E_NOT_BUMP'],
    ['1.3', 'E_BAD_TARGET'],
    ['v1.2.4', 'E_BAD_TARGET'],
    ['', 'E_BAD_TARGET'],
    ['02.0.0', 'E_BAD_TARGET'],
  ]) {
    assert.throws(() => computeNext('1.2.3', target), error => {
      assert.equal(error.code, code, `target ${JSON.stringify(target)}`)
      return true
    })
  }
})

test('rewriteManifestVersion changes only the version value', () => {
  const original = manifestText('fixture-a', '1.2.3')
  const rewritten = rewriteManifestVersion(original, '1.2.3', '2.0.0')
  assert.notEqual(rewritten, original)
  assert.equal(JSON.parse(rewritten).version, '2.0.0')
  assert.equal(rewriteManifestVersion(rewritten, '2.0.0', '1.2.3'), original)
  // Formatting outside the value is byte-stable: same length delta only.
  assert.equal(rewritten.length, original.length + '2.0.0'.length - '1.2.3'.length)
  assert.ok(rewritten.endsWith('}\n'))
})

test('rewriteManifestVersion refuses ambiguous or drifted manifests', () => {
  const nested = [
    '{',
    '  "version": "1.2.3",',
    '  "nested": {',
    '    "version": "1.2.3"',
    '  }',
    '}',
    '',
  ].join('\n')
  assert.throws(() => rewriteManifestVersion(nested, '1.2.3', '1.2.4'), error => {
    assert.equal(error.code, 'E_VERSION_LINE')
    return true
  })
  assert.throws(() => rewriteManifestVersion(manifestText('a', '1.2.4'), '1.2.3', '1.2.5'), error => {
    assert.equal(error.code, 'E_VERSION_DRIFT')
    return true
  })
})

test('rewriteManifestVersion preserves CRLF line endings', () => {
  const original = '{\r\n  "version": "1.2.3",\r\n  "name": "crlf"\r\n}\r\n'
  assert.equal(
    rewriteManifestVersion(original, '1.2.3', '1.2.4'),
    '{\r\n  "version": "1.2.4",\r\n  "name": "crlf"\r\n}\r\n',
  )
})

test('release refuses an inconsistent tree and changes nothing', async t => {
  const root = await makeRepo(t, { packages: { 'core/a': '1.2.3', 'dsh/b': '1.2.2' } })
  const before = await readFile(join(root, 'packages', 'dsh', 'b', 'package.json'), 'utf8')
  await assert.rejects(release(root, { target: 'patch', git: false, log: () => {} }), error => {
    assert.equal(error.code, 'E_VERSION_CHECK')
    return true
  })
  assert.equal(await readFile(join(root, 'packages', 'dsh', 'b', 'package.json'), 'utf8'), before)
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.2.3\n')
})

test('release --dry-run prints the plan and writes nothing', async t => {
  const root = await makeRepo(t)
  const before = await readFile(join(root, 'package.json'), 'utf8')
  const lines = []
  const result = await release(root, { target: 'patch', dryRun: true, git: false, log: line => lines.push(line) })
  assert.equal(result.version, '1.2.4')
  assert.equal(result.dryRun, true)
  assert.ok(lines.some(line => line.includes('1.2.3 -> 1.2.4')), lines.join('\n'))
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), before)
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.2.3\n')
})

test('release --no-git rewrites VERSION and every manifest', async t => {
  const root = await makeRepo(t, { packages: { 'core/a': '1.2.3', 'dsh/b': '1.2.3' } })
  const result = await release(root, { target: 'minor', git: false, log: () => {} })
  assert.equal(result.version, '1.3.0')
  assert.equal(result.tag, null)
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.3.0\n')
  for (const file of ['package.json', join('packages', 'core', 'a', 'package.json'), join('packages', 'dsh', 'b', 'package.json')]) {
    assert.equal(JSON.parse(await readFile(join(root, file), 'utf8')).version, '1.3.0', file)
  }
  const check = await checkVersions(root)
  assert.equal(check.ok, true)
})

test('release with git commits exactly the version files and tags vX.Y.Z', async t => {
  const root = await makeRepo(t)
  await initGitRepo(root)
  const result = await release(root, { target: 'patch', log: () => {} })
  assert.equal(result.version, '1.2.4')
  assert.equal(result.tag, 'v1.2.4')
  assert.match(result.commit, /^[0-9a-f]{40}$/)
  assert.equal(git(root, ['log', '-1', '--format=%s']), 'chore: release v1.2.4')
  assert.equal(git(root, ['rev-list', '--count', 'HEAD']), '2')
  assert.equal(git(root, ['cat-file', '-t', 'v1.2.4']), 'tag')
  assert.equal(git(root, ['rev-parse', 'v1.2.4^{commit}']), git(root, ['rev-parse', 'HEAD']))
  assert.equal(git(root, ['status', '--porcelain', '--untracked-files=no']), '')
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.2.4\n')
  assert.equal(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version, '1.2.4')
})

test('release refuses a dirty tracked tree before writing', async t => {
  const root = await makeRepo(t)
  await initGitRepo(root)
  await writeFile(join(root, 'README.md'), 'local edit\n', 'utf8')
  git(root, ['add', '--', 'README.md'])
  git(root, ['commit', '-q', '-m', 'chore: add readme'])
  await writeFile(join(root, 'README.md'), 'uncommitted edit\n', 'utf8')
  const before = await readFile(join(root, 'VERSION'), 'utf8')
  await assert.rejects(release(root, { target: 'patch', log: () => {} }), error => {
    assert.equal(error.code, 'E_DIRTY_TREE')
    return true
  })
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), before)
  assert.equal(git(root, ['rev-list', '--count', 'HEAD']), '2')
})

test('release refuses an existing tag', async t => {
  const root = await makeRepo(t)
  await initGitRepo(root)
  git(root, ['tag', '-a', 'v1.2.4', '-m', 'v1.2.4'])
  await assert.rejects(release(root, { target: 'patch', log: () => {} }), error => {
    assert.equal(error.code, 'E_TAG_EXISTS')
    return true
  })
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.2.3\n')
})

test('release refuses a detached HEAD', async t => {
  const root = await makeRepo(t)
  await initGitRepo(root)
  git(root, ['checkout', '-q', '--detach', 'HEAD'])
  await assert.rejects(release(root, { target: 'patch', log: () => {} }), error => {
    assert.equal(error.code, 'E_DETACHED_HEAD')
    return true
  })
})

test('CLI: check exits 0 on a consistent checkout and 1 on drift', async t => {
  const good = await makeRepo(t)
  const passed = runCli(['check', '--root', good])
  assert.equal(passed.status, 0, passed.stderr)
  assert.match(passed.stdout, /version check passed: 4 files at v1\.2\.3/)

  const bad = await makeRepo(t, { packages: { 'core/a': '1.2.3', 'dsh/b': '1.2.2' } })
  const failed = runCli(['check', '--root', bad])
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /packages\/dsh\/b\/package\.json is 1\.2\.2 \(expected 1\.2\.3\)/)
})

test('CLI: release --dry-run reports the next version without writing', async t => {
  const root = await makeRepo(t)
  const dry = runCli(['release', '--root', root, '--dry-run', '--no-git', 'patch'])
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /dry run: 1\.2\.3 -> 1\.2\.4/)
  assert.equal(await readFile(join(root, 'VERSION'), 'utf8'), '1.2.3\n')
})

test('CLI: usage errors exit 2', () => {
  const noArgs = runCli([])
  assert.equal(noArgs.status, 2)
  assert.match(noArgs.stderr, /usage:/)
  const noTarget = runCli(['release'])
  assert.equal(noTarget.status, 2)
  const badOption = runCli(['check', '--bogus'])
  assert.equal(badOption.status, 2)
  const badTarget = runCli(['release', 'nope'])
  assert.equal(badTarget.status, 1)
  assert.match(badTarget.stderr, /neither major\|minor\|patch nor x\.y\.z/)
})
