#!/usr/bin/env node
'use strict'

/**
 * version - one version source for the whole workspace.
 *
 * `VERSION` at the repo root is the single source of truth; the root
 * `package.json` and every `packages/<layer>/<name>/package.json` must carry the same
 * `x.y.z` value. Per-package versions are a defect: the capability packages
 * ship together and each client half bakes its own manifest version into the
 * install heartbeat, so drift reports false installs.
 *
 *   node scripts/version.mjs check [--root <dir>]
 *   node scripts/version.mjs release <major|minor|patch|x.y.z> [--dry-run] [--no-git] [--root <dir>]
 *
 * `release` refuses an inconsistent tree, then rewrites the manifests with a
 * surgical line replacement (no JSON re-serialisation), commits exactly the
 * version files and creates an annotated `vX.Y.Z` tag. It never pushes and
 * never repairs drift silently.
 */

import { spawnSync } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(SCRIPT_DIR, '..')

export const VERSION_FILE = 'VERSION'

const CORE_VERSION_RE = /^\d+\.\d+\.\d+$/
// A manifest line: optional indentation, the key, the value, an optional
// trailing comma and trailing whitespace. CRLF is handled by matching \r
// inside the trailing-whitespace group because [ \t] does not include it.
const VERSION_LINE_RE = /^([ \t]*)"version"([ \t]*):([ \t]*)"([^"]*)"([ \t]*)(,?)(\r?)$/

const USAGE = `usage:
  node scripts/version.mjs check [--root <dir>]
  node scripts/version.mjs release <major|minor|patch|x.y.z> [--dry-run] [--no-git] [--root <dir>]

check    fail (exit 1) when VERSION and any package.json disagree
release  rewrite VERSION and every package.json, then commit and tag vX.Y.Z
         --dry-run  print the plan; write no files and touch no git state
         --no-git   rewrite the files only (no commit, no tag)
         --root     run against another checkout (default: this repository)`

export class VersionError extends Error {
  constructor(message, code = 'E_VERSION') {
    super(message)
    this.name = 'VersionError'
    this.code = code
  }
}

function fail(message, code) {
  throw new VersionError(message, code)
}

function splitVersion(value) {
  return value.split('.').map(part => Number.parseInt(part, 10))
}

function hasLeadingZero(value) {
  return value.split('.').some(part => part.length > 1 && part.startsWith('0'))
}

/** Parse a strict `x.y.z` core version, rejecting ranges and pre-releases. */
export function parseVersion(value, source = 'version') {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!CORE_VERSION_RE.test(text)) fail(`${source} must be x.y.z (got ${JSON.stringify(text)})`, 'E_VERSION_FORMAT')
  if (hasLeadingZero(text)) fail(`${source} must not contain leading zeros (got ${JSON.stringify(text)})`, 'E_VERSION_FORMAT')
  return text
}

export function compareVersions(left, right) {
  const a = splitVersion(left)
  const b = splitVersion(right)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
  }
  return 0
}

/** Classify the release target before any file or git work is attempted. */
function parseTarget(target) {
  const keyword = String(target ?? '').trim().toLowerCase()
  if (keyword === 'major' || keyword === 'minor' || keyword === 'patch') return { keyword }
  if (CORE_VERSION_RE.test(keyword) && !hasLeadingZero(keyword)) return { explicit: keyword }
  fail(`"${target}" is neither major|minor|patch nor x.y.z`, 'E_BAD_TARGET')
}

/**
 * Resolve the next version from a bump keyword or an explicit `x.y.z`.
 * An explicit version must be strictly greater than the current one so a
 * release can never move the single source backwards.
 */
export function computeNext(current, target) {
  const base = parseVersion(current, 'current version')
  const parsed = parseTarget(target)
  let next
  if (parsed.keyword === 'major' || parsed.keyword === 'minor' || parsed.keyword === 'patch') {
    const [major, minor, patch] = splitVersion(base)
    next = parsed.keyword === 'major'
      ? [major + 1, 0, 0]
      : parsed.keyword === 'minor'
        ? [major, minor + 1, 0]
        : [major, minor, patch + 1]
  } else {
    next = splitVersion(parsed.explicit)
  }
  const nextVersion = next.join('.')
  if (compareVersions(nextVersion, base) <= 0) {
    fail(`next version ${nextVersion} must be greater than current ${base}`, 'E_NOT_BUMP')
  }
  return nextVersion
}

export async function readVersionFile(root = REPO_ROOT) {
  const base = resolve(root)
  const path = join(base, VERSION_FILE)
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      fail(`VERSION file not found at ${path}; create it with the release version, e.g. "0.5.0"`, 'E_NO_VERSION_FILE')
    }
    throw error
  }
  const version = parseVersion(raw, VERSION_FILE)
  return { version, path, raw }
}

/** Sorted subdirectory names of one directory (empty when it does not exist). */
async function subdirectories(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  return entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
}

/** Workspace manifests: one per `packages/<layer>/<name>` directory. */
async function packageManifestFiles(root) {
  const packagesDir = join(root, 'packages')
  const files = []
  for (const layer of await subdirectories(packagesDir)) {
    for (const name of await subdirectories(join(packagesDir, layer))) {
      files.push(join(packagesDir, layer, name, 'package.json'))
    }
  }
  return files
}

/**
 * Every manifest that must carry the single version: the workspace root plus
 * every `packages/<layer>/<name>/package.json` (the pnpm workspace globs are
 * `packages/core/*`, `packages/dsh/*` and `packages/cli/*`). A new package is
 * picked up without registration.
 */
export async function readManifests(root = REPO_ROOT) {
  const base = resolve(root)
  const files = [join(base, 'package.json'), ...(await packageManifestFiles(base))]
  const manifests = []
  for (const file of files) {
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT' && file !== files[0]) continue
      fail(`cannot read manifest ${file}: ${error.code ?? error.message}`, 'E_MANIFEST')
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      fail(`manifest is not valid JSON: ${file} (${error.message})`, 'E_MANIFEST')
    }
    if (typeof parsed.version !== 'string' || parsed.version.trim() === '') {
      fail(`manifest has no string version: ${file}`, 'E_MANIFEST')
    }
    manifests.push({
      path: file,
      relPath: relative(base, file),
      version: parseVersion(parsed.version, `version in ${relative(base, file)}`),
      text,
    })
  }
  return manifests
}

/** The shared consistency check behind `version:check` and `version:release`. */
export async function checkVersions(root = REPO_ROOT) {
  const base = resolve(root)
  const versionFile = await readVersionFile(base)
  const manifests = await readManifests(base)
  const mismatches = manifests
    .filter(manifest => manifest.version !== versionFile.version)
    .map(manifest => ({
      path: manifest.relPath,
      version: manifest.version,
      expected: versionFile.version,
    }))
  return {
    ok: mismatches.length === 0,
    expected: versionFile.version,
    versionFile: VERSION_FILE,
    manifests,
    mismatches,
  }
}

/**
 * Replace the single top-level `"version"` line, byte for byte everywhere
 * else: editing a manifest must not reformat arrays, reorder keys or strip
 * the trailing newline (the committed files are reviewed as diffs).
 */
export function rewriteManifestVersion(text, current, next) {
  const matches = [...text.matchAll(new RegExp(VERSION_LINE_RE.source, 'gm'))]
  if (matches.length !== 1) {
    fail(`expected exactly one top-level "version" line, found ${matches.length}`, 'E_VERSION_LINE')
  }
  const [match] = matches
  const found = match[4]
  if (found !== current) fail(`manifest version is ${found}, expected ${current}`, 'E_VERSION_DRIFT')
  const replacement = `${match[1]}"version"${match[2]}:${match[3]}"${next}"${match[5]}${match[6]}${match[7]}`
  const nextText = text.slice(0, match.index) + replacement + text.slice(match.index + match[0].length)
  const prefixStable = nextText.slice(0, match.index) === text.slice(0, match.index)
  const suffixStable = nextText.slice(match.index + replacement.length) === text.slice(match.index + match[0].length)
  const lengthStable = nextText.length === text.length - found.length + next.length
  if (!prefixStable || !suffixStable || !lengthStable) {
    fail('version rewrite changed more than the version value', 'E_REWRITE')
  }
  let parsed
  try {
    parsed = JSON.parse(nextText)
  } catch (error) {
    fail(`version rewrite produced invalid JSON (${error.message})`, 'E_REWRITE')
  }
  if (parsed.version !== next) fail(`version rewrite produced ${parsed.version}, expected ${next}`, 'E_REWRITE')
  return nextText
}

async function writeVersionFiles(root, current, next) {
  const base = resolve(root)
  const manifests = await readManifests(base)
  // Rewrite every text before touching the disk so a bad manifest aborts the
  // whole release instead of leaving a half-updated tree.
  const pending = manifests.map(manifest => ({
    ...manifest,
    nextText: rewriteManifestVersion(manifest.text, current, next),
  }))
  const changed = []
  for (const manifest of pending) {
    if (manifest.nextText === manifest.text) continue
    await writeFile(manifest.path, manifest.nextText, 'utf8')
    changed.push({ path: manifest.relPath, from: manifest.version, to: next })
  }
  await writeFile(join(base, VERSION_FILE), `${next}\n`, 'utf8')
  changed.push({ path: VERSION_FILE, from: current, to: next })
  return changed
}

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: resolve(root), encoding: 'utf8' })
  if (result.error) fail(`cannot run git (${result.error.message})`, 'E_GIT')
  return {
    status: result.status ?? 1,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  }
}

function inspectGit(root, nextVersion) {
  const inside = runGit(root, ['rev-parse', '--is-inside-work-tree'])
  if (inside.status !== 0 || inside.stdout !== 'true') {
    fail('not a git worktree; run inside the repository or pass --no-git', 'E_GIT')
  }
  const branch = runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout
  const dirty = runGit(root, ['status', '--porcelain', '--untracked-files=no'])
    .stdout.split('\n')
    .filter(Boolean)
  const tag = runGit(root, ['rev-parse', '-q', '--verify', `refs/tags/v${nextVersion}`])
  return { branch, detached: branch === 'HEAD', dirty, tagExists: tag.status === 0 }
}

function assertGitReady(root, nextVersion) {
  const state = inspectGit(root, nextVersion)
  if (state.detached) fail('HEAD is detached; check out the release branch first', 'E_DETACHED_HEAD')
  if (state.tagExists) fail(`tag v${nextVersion} already exists`, 'E_TAG_EXISTS')
  if (state.dirty.length > 0) {
    fail(
      `working tree has uncommitted changes to tracked files:\n  ${state.dirty.slice(0, 5).join('\n  ')}\ncommit or stash them first (or pass --no-git)`,
      'E_DIRTY_TREE',
    )
  }
  return state
}

function describeMismatches(mismatches) {
  return mismatches.map(item => `  - ${item.path}: ${item.version} (expected ${item.expected})`).join('\n')
}

export async function release(root = REPO_ROOT, options = {}) {
  const base = resolve(root)
  const dryRun = options.dryRun === true
  const useGit = options.git !== false
  const log = options.log ?? (line => console.log(line))
  const { target } = options
  if (target === undefined || target === '') {
    fail('release needs a target: major, minor, patch or an explicit x.y.z', 'E_BAD_TARGET')
  }

  // 0. Reject a malformed target before touching files or git.
  parseTarget(target)

  // 1. Same check as `pnpm run version:check`; drift is never repaired here.
  const check = await checkVersions(base)
  if (!check.ok) {
    fail(
      `version check failed: VERSION is ${check.expected}\n${describeMismatches(check.mismatches)}\nrelease does not repair drift; align the files first`,
      'E_VERSION_CHECK',
    )
  }
  const current = check.expected
  const next = computeNext(current, target)
  const tag = `v${next}`
  const planned = check.manifests.map(manifest => ({
    path: manifest.relPath,
    from: manifest.version,
    to: next,
    changed: manifest.version !== next,
  }))

  // 2. Git preconditions run before anything is written.
  let branch = null
  if (useGit) {
    branch = assertGitReady(base, next).branch
    if (branch === 'main' || branch === 'master') {
      log(`warning: releasing on ${branch}; the release commit lands on the current branch`)
    }
  }

  // 3. Dry run: report the plan, change nothing.
  if (dryRun) {
    log(`dry run: ${current} -> ${next}`)
    log(`tag: ${tag} (annotated)`)
    for (const item of planned) {
      log(`  ${item.changed ? 'update' : 'keep  '} ${item.path}: ${item.from} -> ${item.to}`)
    }
    log(`  update ${VERSION_FILE}: ${current} -> ${next}`)
    if (useGit) log(`commit: chore: release ${tag}`)
    else log('git: skipped (--no-git)')
    return {
      ok: true,
      dryRun: true,
      previous: current,
      version: next,
      branch,
      tag: useGit ? tag : null,
      commit: null,
      files: [VERSION_FILE, ...planned.map(item => item.path)],
    }
  }

  // 4. Write, then verify with the same check before committing.
  const changed = await writeVersionFiles(base, current, next)
  const after = await checkVersions(base)
  if (!after.ok) {
    fail(`post-write check failed:\n${describeMismatches(after.mismatches)}`, 'E_POST_WRITE')
  }
  for (const item of changed) log(`updated ${item.path}: ${item.from} -> ${item.to}`)
  const unchanged = planned.filter(item => !item.changed).map(item => item.path)
  if (unchanged.length > 0) log(`already at ${next}: ${unchanged.join(', ')}`)

  if (!useGit) {
    log(`done: version ${next}; commit and tag ${tag} were skipped (--no-git)`)
    return {
      ok: true,
      dryRun: false,
      previous: current,
      version: next,
      branch,
      tag: null,
      commit: null,
      files: changed.map(item => item.path),
    }
  }

  // 5. Commit exactly the version files (never `git add -A`), then tag.
  const files = [...new Set([VERSION_FILE, ...planned.map(item => item.path)])]
  const add = runGit(base, ['add', '--', ...files])
  if (add.status !== 0) fail(`git add failed: ${add.stderr || add.stdout}`, 'E_GIT_COMMIT')
  const commit = runGit(base, ['commit', '-m', `chore: release ${tag}`])
  if (commit.status !== 0) {
    fail(
      `git commit failed; the version files are rewritten but nothing was committed or tagged:\n${commit.stderr || commit.stdout}\nrecover with: git checkout -- ${files.join(' ')}`,
      'E_GIT_COMMIT',
    )
  }
  const sha = runGit(base, ['rev-parse', 'HEAD']).stdout
  const tagged = runGit(base, ['tag', '-a', tag, '-m', tag])
  if (tagged.status !== 0) {
    fail(
      `git tag ${tag} failed; commit ${sha} exists but the tag does not:\n${tagged.stderr || tagged.stdout}\ncreate it with: git tag -a ${tag} -m ${tag}`,
      'E_GIT_TAG',
    )
  }

  log(`released ${tag}: ${changed.length} files rewritten, commit ${sha}`)
  log('next: git push --follow-tags   (not run by this script)')
  return {
    ok: true,
    dryRun: false,
    previous: current,
    version: next,
    branch,
    tag,
    commit: sha,
    files,
  }
}

function parseArguments(argv) {
  const options = { root: REPO_ROOT, dryRun: false, git: true, help: false }
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--no-git') options.git = false
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--root') {
      const value = argv[index + 1]
      index += 1
      if (value === undefined || value === '') fail('--root needs a directory', 'E_ARGS')
      options.root = isAbsolute(value) ? value : resolve(process.cwd(), value)
    } else if (arg.startsWith('-')) fail(`unknown option ${arg}`, 'E_ARGS')
    else positional.push(arg)
  }
  return { options, positional }
}

function report(error) {
  console.error(`version: ${error instanceof Error ? error.message : String(error)}`)
  if (!(error instanceof VersionError)) console.error(error.stack ?? '')
}

async function runCheck(root) {
  const result = await checkVersions(root)
  for (const manifest of result.manifests) console.log(`  ${manifest.relPath}  ${manifest.version}`)
  console.log(`  ${VERSION_FILE}  ${result.expected}`)
  if (!result.ok) {
    console.error(`version check failed: VERSION is ${result.expected}`)
    for (const item of result.mismatches) {
      console.error(`  ${item.path} is ${item.version} (expected ${item.expected})`)
    }
    return 1
  }
  console.log(`version check passed: ${result.manifests.length + 1} files at v${result.expected}`)
  return 0
}

export async function main(argv = process.argv.slice(2)) {
  let parsed
  try {
    parsed = parseArguments(argv)
  } catch (error) {
    report(error)
    console.error(USAGE)
    return 2
  }
  if (parsed.options.help) {
    console.log(USAGE)
    return 0
  }
  const [command, ...rest] = parsed.positional
  if (command === undefined) {
    console.error(USAGE)
    return 2
  }
  try {
    if (command === 'check') {
      if (rest.length > 0) fail(`check takes no arguments (got ${rest.join(' ')})`, 'E_ARGS')
      return await runCheck(parsed.options.root)
    }
    if (command === 'release') {
      if (rest.length !== 1) fail('release needs exactly one target: major, minor, patch or x.y.z', 'E_ARGS')
      await release(parsed.options.root, {
        target: rest[0],
        dryRun: parsed.options.dryRun,
        git: parsed.options.git,
      })
      return 0
    }
    fail(`unknown command "${command}"`, 'E_ARGS')
  } catch (error) {
    report(error)
    return error instanceof VersionError && error.code === 'E_ARGS' ? 2 : 1
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  main().then(
    code => { process.exitCode = code },
    error => {
      report(error)
      process.exitCode = 1
    },
  )
}
