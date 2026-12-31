/**
 * Bundle consistency guard: the distribution bundle (@zlink-cloudtech/dsh-remote)
 * must mount exactly the capability packages this workspace holds, and the rows it
 * inserts must stay namespaced so a standalone install can coexist.
 */
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

/** Repository root, the directory holding packages/dsh/. */
export const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url))

/** Package name of the distribution bundle. */
export const AGGREGATE_NAME = "@zlink-cloudtech/dsh-remote"

/** Prefix every aggregate row id must carry (namespacing contract). */
export const ROW_ID_PREFIX = "remote-"

/** DSH app-layer package directory (packages/dsh/* in pnpm-workspace.yaml). */
const PACKAGES_DIR = join("packages", "dsh")

/**
 * Patch files a bundle declares, normalized the way app-boot reads them.
 * @param manifest - a parsed package.json
 * @returns the declared patch paths, or an empty list for a non-bundle
 */
export function bundlePatchFiles(manifest) {
  const declared = manifest?.dsh?.bundle?.patch
  if (typeof declared === "string") return [declared]
  if (!Array.isArray(declared)) return []
  return declared.every((file) => typeof file === "string") ? declared : []
}

/** Whether a manifest declares a bundle patch. */
export function isBundle(manifest) {
  return bundlePatchFiles(manifest).length > 0
}

/**
 * Rows an insert patch list declares, read line by line (no YAML parser).
 * @param text - the patch file contents
 * @returns rows as { id, name } pairs in file order
 */
export function patchRows(text) {
  const rows = []
  let insertIndent = -1
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === "" || trimmed.startsWith("#")) continue
    const indent = line.length - line.trimStart().length
    if (insertIndent >= 0 && indent <= insertIndent) insertIndent = -1
    if (/^-\s*insert\s*:\s*$/.test(trimmed)) {
      insertIndent = indent
      continue
    }
    if (insertIndent < 0) continue
    const id = /^-\s*id\s*:\s*(.+)$/.exec(trimmed)
    if (id) {
      rows.push({ id: unquote(id[1]), name: undefined })
      continue
    }
    const name = /^name\s*:\s*(.+)$/.exec(trimmed)
    const last = rows.at(-1)
    if (name && last !== undefined && last.name === undefined) last.name = unquote(name[1])
  }
  return rows
}

/** Strip the optional YAML quotes around a scalar. */
function unquote(value) {
  const text = value.trim()
  const quoted = /^([\u0022\u0027])(.*)\1$/.exec(text)
  return quoted === null ? text : quoted[2]
}
/**
 * Every workspace package, aggregate included.
 * @param root - repository root
 * @returns package records sorted by name
 */
export async function readPackages(root = REPO_ROOT) {
  const dir = join(root, PACKAGES_DIR)
  const entries = await readdir(dir, { withFileTypes: true })
  const packages = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(dir, entry.name, "package.json")
    let text
    try {
      text = await readFile(path, "utf8")
    } catch (error) {
      if (error?.code === "ENOENT") continue
      throw error
    }
    const manifest = JSON.parse(text)
    packages.push({ name: manifest.name, dir: join(dir, entry.name), manifest })
  }
  return packages.sort((left, right) => left.name.localeCompare(right.name))
}

/** Read every row one package declares, across its bundle patch files. */
async function rowsOf(entry) {
  const rows = []
  for (const file of bundlePatchFiles(entry.manifest)) {
    rows.push(...patchRows(await readFile(join(entry.dir, file), "utf8")))
  }
  return rows
}

/** The row id suggestion for a capability package name. */
function suggestedRowId(name) {
  return ROW_ID_PREFIX + name.replace(/^@[^/]+\//, "").replace(/^dsh-/, "")
}
/**
 * Check the aggregate bundle against every capability package.
 * @param root - repository root
 * @returns ok, failures, capabilities and rows
 */
export async function checkBundle(root = REPO_ROOT) {
  const failures = []
  const packages = await readPackages(root)
  const aggregate = packages.find((entry) => entry.name === AGGREGATE_NAME)
  if (aggregate === undefined) {
    return {
      ok: false,
      failures: [AGGREGATE_NAME + ": no such package under packages/dsh/"],
      capabilities: [],
      rows: [],
    }
  }
  if (!isBundle(aggregate.manifest)) {
    failures.push(AGGREGATE_NAME + ": declares no dsh.bundle.patch, so it mounts nothing")
  }
  const capabilities = packages.filter((entry) => entry.name !== AGGREGATE_NAME && isBundle(entry.manifest))
  if (capabilities.length === 0) {
    failures.push(AGGREGATE_NAME + ": found no capability package (a package declaring dsh.bundle.patch) to mount")
  }

  // 1. dependencies are the binding mechanism: the declared set must match the capabilities.
  const declared = new Set(Object.keys(aggregate.manifest.dependencies ?? {}))
  const capabilityNames = new Set(capabilities.map((capability) => capability.name))
  for (const capability of capabilities) {
    if (declared.has(capability.name)) continue
    const elsewhere = ["peerDependencies", "devDependencies", "optionalDependencies"].filter(
      (field) => aggregate.manifest[field]?.[capability.name] !== undefined,
    )
    failures.push(
      elsewhere.length > 0
        ? `${AGGREGATE_NAME}: ${capability.name} is declared under ${elsewhere.join("/")} only; rows bind only when the bundle lists the package under dependencies -- add "${capability.name}": "workspace:^" to its dependencies`
        : `${AGGREGATE_NAME}: dependency ${capability.name} is missing -- add "${capability.name}": "workspace:^" to its package.json dependencies`
    )
  }
  for (const name of declared) {
    if (capabilityNames.has(name)) continue
    failures.push(
      name === AGGREGATE_NAME
        ? `${AGGREGATE_NAME}: declares itself as a dependency; remove it`
        : `${AGGREGATE_NAME}: dependency ${name} declares no dsh.bundle.patch; remove it or make it a capability bundle`
    )
  }

  // 2. one namespaced row per capability, never a capability own row id.
  const rows = await rowsOf(aggregate)
  const ownRowIds = new Map()
  for (const capability of capabilities) {
    const own = await rowsOf(capability)
    if (own.length !== 1 || own[0].name !== capability.name || own[0].id === undefined) {
      failures.push(
        `${capability.name}: its own cordis.patch.yml must insert exactly one row named after the package -- found ${JSON.stringify(own)}`
      )
      continue
    }
    ownRowIds.set(capability.name, own[0].id)
  }
  const seenIds = new Set()
  for (const row of rows) {
    if (row.id === undefined) {
      failures.push(`${AGGREGATE_NAME}: a row in its cordis.patch.yml has no id; every inserted row needs one`)
      continue
    }
    if (!row.id.startsWith(ROW_ID_PREFIX)) {
      failures.push(`${AGGREGATE_NAME}: row id ${row.id} must start with ${ROW_ID_PREFIX} so a standalone install cannot collide with it`)
    }
    if (seenIds.has(row.id)) {
      failures.push(`${AGGREGATE_NAME}: row id ${row.id} is inserted twice; keep one row per package`)
    }
    seenIds.add(row.id)
    if (row.name === AGGREGATE_NAME) {
      failures.push(`${AGGREGATE_NAME}: inserts a row for itself; the bundle mounts capabilities, not itself`)
    } else if (!capabilityNames.has(row.name)) {
      failures.push(`${AGGREGATE_NAME}: row ${row.id} names ${row.name ?? "(nothing)"}, which is not a capability package; add the package to dependencies and give it a row`)
    } else if (ownRowIds.get(row.name) === row.id) {
      failures.push(`${AGGREGATE_NAME}: row id ${row.id} reuses the row id of ${row.name}; namespace it (${ROW_ID_PREFIX}...) or the two layers insert one id twice`)
    }
  }
  const insertedNames = new Set(rows.map((row) => row.name))
  for (const capability of capabilities) {
    if (insertedNames.has(capability.name)) continue
    failures.push(
      `${AGGREGATE_NAME}: its cordis.patch.yml inserts no row for ${capability.name}; add a row with id ${suggestedRowId(capability.name)} and name "${capability.name}"`
    )
  }

  // 3. one DSH engine range for the family.
  const engines = aggregate.manifest.dsh?.engines?.dsh
  if (typeof engines !== "string" || engines === "") {
    failures.push(`${AGGREGATE_NAME}: declares no dsh.engines.dsh; every bundle must state the DSH range it supports`)
  } else {
    for (const capability of capabilities) {
      const own = capability.manifest.dsh?.engines?.dsh
      if (own === engines) continue
      failures.push(`${capability.name}: dsh.engines.dsh is ${JSON.stringify(own)}, but ${AGGREGATE_NAME} declares ${JSON.stringify(engines)}; align them`)
    }
  }

  return { ok: failures.length === 0, failures, capabilities, rows }
}

/** Print a report and return the process exit code. */
async function main() {
  const result = await checkBundle()
  if (!result.ok) {
    for (const failure of result.failures) process.stderr.write(`check:bundle: ${failure}\n`)
    return 1
  }
  const count = result.capabilities.length
  process.stdout.write(`check:bundle: ${AGGREGATE_NAME} mounts ${count} capabilit${count === 1 ? "y" : "ies"}\n`)
  for (const row of result.rows) process.stdout.write(`  ${row.id} -> ${row.name}\n`)
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main()
}
