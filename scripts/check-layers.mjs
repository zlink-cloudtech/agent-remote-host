#!/usr/bin/env node
/**
 * Layer guard: keeps the core / app split honest.
 *
 * The workspace has three layers, one directory each:
 *
 *   packages/core/*  domain cores. No DSH, no app code, no repo shared/ tree.
 *                    Capability cores (ssh-core, kube-core) never depend on
 *                    each other; the only core they may share is remote-core.
 *   packages/dsh/*   DSH plugin apps. Capability plugins never depend on each
 *                    other; only the aggregate bundle lists them together.
 *   packages/cli/*   standalone apps. No DSH SDK, no DSH plugin package.
 *
 * Both the manifest (every dependency field) and the import specifiers under
 * src/ and tests/ are checked. A relative import may not leave its package,
 * except that tests may reuse a core package's tests/helpers/ fixtures.
 *
 *   node scripts/check-layers.mjs
 */
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root, the directory holding packages/. */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Layer directories under packages/, in dependency order. */
export const LAYERS = ['core', 'dsh', 'cli']

/** The single core every other core and app may share. */
export const SHARED_CORE = '@zlink-cloudtech/remote-core'

/** Package name of the DSH distribution bundle (may list dsh capability packages). */
export const AGGREGATE_NAME = '@zlink-cloudtech/dsh-remote'

/** Scope of every DSH SDK package. */
const DSH_SDK = '@deepseek-ai/'

/** Manifest fields whose entries count as dependencies. */
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

/** Source directories whose imports are scanned. */
const SCANNED_DIRS = ['src', 'tests']

/** File extensions whose imports are scanned. */
const SCANNED_FILE = /\.(?:[cm]?[jt]sx?)$/

/** Import specifiers: static/dynamic import, export-from and require. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g

/**
 * Every workspace package with its layer.
 * @param root - repository root
 * @returns records sorted by layer then directory
 */
export async function readWorkspace(root = REPO_ROOT) {
  const packages = []
  for (const layer of LAYERS) {
    const layerDir = join(root, 'packages', layer)
    let entries
    try {
      entries = await readdir(layerDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const entry of entries.filter(item => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = join(layerDir, entry.name)
      let text
      try {
        text = await readFile(join(dir, 'package.json'), 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT') continue
        throw error
      }
      packages.push({ layer, dir, manifest: JSON.parse(text), name: JSON.parse(text).name })
    }
  }
  return packages
}

/** Every dependency name a manifest declares, with the field it sits in. */
function dependenciesOf(manifest) {
  const deps = []
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(manifest[field] ?? {})) deps.push({ name, field })
  }
  return deps
}

/** Files under one directory (recursive), skipping node_modules and build output. */
async function listFiles(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const files = []
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'lib') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...await listFiles(path))
    else if (SCANNED_FILE.test(entry.name)) files.push(path)
  }
  return files
}

/**
 * Every import specifier in one source text.
 * @param text - file contents
 * @returns specifiers in file order
 */
export function importSpecifiers(text) {
  return [...text.matchAll(SPECIFIER)].map(match => match[2])
}

/** The bare package name of a specifier (`@scope/name` or `name`). */
function packageNameOf(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/** Whether `path` is `base` or lies inside it. */
function isInside(path, base) {
  const rel = relative(base, path)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..')
}

/**
 * The reason one dependency breaks the layer rules, or undefined.
 * @param pkg - the depending package record
 * @param target - the depended-on package name
 * @param byName - workspace packages by name
 */
function dependencyViolation(pkg, target, byName) {
  const other = byName.get(target)
  if (pkg.layer === 'core') {
    if (target.startsWith(DSH_SDK)) return 'a core package must not depend on the DSH SDK'
    if (other !== undefined && other.layer !== 'core') return `a core package must not depend on the ${other.layer} app layer`
    if (other !== undefined && target !== SHARED_CORE && pkg.name !== SHARED_CORE) return `capability cores must not depend on each other (only ${SHARED_CORE} is shared)`
    if (other !== undefined && pkg.name === SHARED_CORE) return `${SHARED_CORE} must not depend on another core`
    return undefined
  }
  if (pkg.layer === 'cli') {
    if (target.startsWith(DSH_SDK)) return 'a CLI app must not depend on the DSH SDK'
    if (other !== undefined && other.layer !== 'core') return `a CLI app may depend on core packages only, not the ${other.layer} layer`
    return undefined
  }
  if (other !== undefined && other.layer === 'cli') return 'a DSH plugin must not depend on a CLI app'
  if (other !== undefined && other.layer === 'dsh' && pkg.name !== AGGREGATE_NAME) return `DSH capability plugins must not depend on each other (only ${AGGREGATE_NAME} lists them)`
  return undefined
}

/**
 * The reason one relative import leaves its package illegally, or undefined.
 * @param pkg - the importing package record
 * @param file - absolute importing file
 * @param specifier - the relative specifier
 * @param root - repository root
 * @param coreDirs - absolute directories of every core package
 */
function relativeViolation(pkg, file, specifier, root, coreDirs) {
  const target = resolve(dirname(file), specifier)
  if (isInside(target, pkg.dir)) return undefined
  const inTests = isInside(file, join(pkg.dir, 'tests'))
  if (inTests && coreDirs.some(dir => isInside(target, join(dir, 'tests', 'helpers')))) return undefined
  return `relative import leaves the package (${relative(root, target).split(sep).join('/')}); import a workspace package by name instead`
}

/**
 * Check every workspace package against the layer rules.
 * @param root - repository root
 * @returns ok, failures and the package records
 */
export async function checkLayers(root = REPO_ROOT) {
  const packages = await readWorkspace(root)
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]))
  const coreDirs = packages.filter(pkg => pkg.layer === 'core').map(pkg => pkg.dir)
  const failures = []
  for (const pkg of packages) {
    for (const { name, field } of dependenciesOf(pkg.manifest)) {
      const reason = dependencyViolation(pkg, name, byName)
      if (reason !== undefined) failures.push(`${pkg.name}: ${field} ${name}: ${reason}`)
    }
    for (const scanned of SCANNED_DIRS) {
      for (const file of await listFiles(join(pkg.dir, scanned))) {
        const where = relative(root, file).split(sep).join('/')
        for (const specifier of importSpecifiers(await readFile(file, 'utf8'))) {
          if (specifier.startsWith('.')) {
            const reason = relativeViolation(pkg, file, specifier, root, coreDirs)
            if (reason !== undefined) failures.push(`${where}: '${specifier}': ${reason}`)
            continue
          }
          if (specifier.startsWith('node:')) continue
          const target = packageNameOf(specifier)
          if (target === pkg.name) continue
          const reason = dependencyViolation(pkg, target, byName)
          if (reason !== undefined) failures.push(`${where}: '${specifier}': ${reason}`)
        }
      }
    }
  }
  return { ok: failures.length === 0, failures, packages }
}

/** Print a report and return the process exit code. */
async function main() {
  const result = await checkLayers()
  if (!result.ok) {
    for (const failure of result.failures) process.stderr.write(`check:layers: ${failure}\n`)
    return 1
  }
  const counts = LAYERS.map(layer => `${result.packages.filter(pkg => pkg.layer === layer).length} ${layer}`)
  process.stdout.write(`check:layers: ${counts.join(', ')} packages follow the layer rules\n`)
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main()
}
