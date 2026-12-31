/**
 * Tests for the bundle consistency guard (check-bundle.mjs).
 */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { AGGREGATE_NAME, REPO_ROOT, checkBundle, patchRows } from "./check-bundle.mjs"

const ENGINES = ">=0.2.3-alpha.3"

function patchText(rows) {
  const lines = ["- insert:"]
  for (const [id, name] of rows) lines.push(`    - id: ${id}`, `      name: "${name}"`)
  return lines.join("\n") + "\n"
}

function capabilityManifest(name) {
  return {
    name,
    version: "0.5.0",
    dsh: { engines: { dsh: ENGINES }, bundle: { patch: "./cordis.patch.yml" } },
  }
}

function baseSpec() {
  return [
    [
      "dsh-remote",
      {
        name: AGGREGATE_NAME,
        version: "0.5.0",
        dsh: { engines: { dsh: ENGINES }, bundle: { patch: "./cordis.patch.yml" } },
        dependencies: {
          "@zlink-cloudtech/dsh-remote-panel": "workspace:^",
          "@zlink-cloudtech/dsh-ssh": "workspace:^",
          "@zlink-cloudtech/dsh-kube": "workspace:^",
        },
      },
      patchText([
        ["remote-shell", "@zlink-cloudtech/dsh-remote-panel"],
        ["remote-ssh", "@zlink-cloudtech/dsh-ssh"],
        ["remote-kube", "@zlink-cloudtech/dsh-kube"],
      ]),
    ],
    ["dsh-remote-panel", capabilityManifest("@zlink-cloudtech/dsh-remote-panel"), patchText([["remote-panel", "@zlink-cloudtech/dsh-remote-panel"]])],
    ["dsh-ssh", capabilityManifest("@zlink-cloudtech/dsh-ssh"), patchText([["ssh", "@zlink-cloudtech/dsh-ssh"]])],
    ["dsh-kube", capabilityManifest("@zlink-cloudtech/dsh-kube"), patchText([["kube", "@zlink-cloudtech/dsh-kube"]])],
  ]
}

async function makeRepo(spec) {
  const root = await mkdtemp(join(tmpdir(), "check-bundle-"))
  for (const [dir, manifest, patch] of spec) {
    await mkdir(join(root, "packages", "dsh", dir), { recursive: true })
    await writeFile(join(root, "packages", "dsh", dir, "package.json"), JSON.stringify(manifest, null, 2))
    if (patch !== undefined) await writeFile(join(root, "packages", "dsh", dir, "cordis.patch.yml"), patch)
  }
  return root
}

async function inspectSpec(mutate) {
  const spec = structuredClone(baseSpec())
  if (mutate !== undefined) mutate(spec)
  const root = await makeRepo(spec)
  try {
    return await checkBundle(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** Index of the aggregate record inside a fixture spec. */
function aggregateAt(spec) {
  return spec.find((entry) => entry[1].name === AGGREGATE_NAME)
}
/** Index of a capability record inside a fixture spec. */
function capabilityAt(spec, dir) {
  return spec.find((entry) => entry[0] === dir)
}
test("patchRows reads ids and names in file order", () => {
  const rows = patchRows(["# comment", "- insert:", "    - id: remote-a", "      name: \"@scope/a\"", "    - id: remote-b", "      name: \"@scope/b\"", ""].join("\n"))
  assert.deepEqual(rows, [
    { id: "remote-a", name: "@scope/a" },
    { id: "remote-b", name: "@scope/b" },
  ])
})

test("the repository bundle and its capabilities agree", async () => {
  const result = await checkBundle(REPO_ROOT)
  assert.deepEqual(result.failures, [])
  assert.equal(result.ok, true)
  assert.equal(result.capabilities.length, 3)
})

test("a complete fixture passes", async () => {
  const result = await inspectSpec()
  assert.deepEqual(result.failures, [])
})

test("a missing dependency is reported with the line to add", async () => {
  const result = await inspectSpec((spec) => {
    delete aggregateAt(spec)[1].dependencies["@zlink-cloudtech/dsh-ssh"]
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((failure) => failure.includes("dependency @zlink-cloudtech/dsh-ssh is missing") && failure.includes("workspace:^")))
})

test("a dependency declared as a peer only is reported", async () => {
  const result = await inspectSpec((spec) => {
    const aggregate = aggregateAt(spec)[1]
    const spec_ = aggregate.dependencies["@zlink-cloudtech/dsh-kube"]
    delete aggregate.dependencies["@zlink-cloudtech/dsh-kube"]
    aggregate.peerDependencies = { "@zlink-cloudtech/dsh-kube": spec_ }
  })
  assert.ok(result.failures.some((failure) => failure.includes("peerDependencies only") && failure.includes("@zlink-cloudtech/dsh-kube")))
})

test("a dependency that is not a capability bundle is reported", async () => {
  const result = await inspectSpec((spec) => {
    aggregateAt(spec)[1].dependencies["@scope/plain"] = "^1.0.0"
  })
  assert.ok(result.failures.some((failure) => failure.includes("@scope/plain") && failure.includes("dsh.bundle.patch")))
})

test("a missing aggregate row is reported", async () => {
  const result = await inspectSpec((spec) => {
    const aggregate = aggregateAt(spec)
    aggregate[2] = patchText([
      ["remote-shell", "@zlink-cloudtech/dsh-remote-panel"],
      ["remote-ssh", "@zlink-cloudtech/dsh-ssh"],
    ])
  })
  assert.ok(result.failures.some((failure) => failure.includes("inserts no row for @zlink-cloudtech/dsh-kube") && failure.includes("remote-kube")))
})

test("an aggregate row id without the namespace is reported", async () => {
  const result = await inspectSpec((spec) => {
    const aggregate = aggregateAt(spec)
    aggregate[2] = patchText([
      ["remote-shell", "@zlink-cloudtech/dsh-remote-panel"],
      ["aggregate-ssh", "@zlink-cloudtech/dsh-ssh"],
      ["remote-kube", "@zlink-cloudtech/dsh-kube"],
    ])
  })
  assert.ok(result.failures.some((failure) => failure.includes("aggregate-ssh") && failure.includes("must start with remote-")))
})

test("reusing a capability own row id is reported", async () => {
  const result = await inspectSpec((spec) => {
    const aggregate = aggregateAt(spec)
    aggregate[2] = patchText([
      ["remote-shell", "@zlink-cloudtech/dsh-remote-panel"],
      ["ssh", "@zlink-cloudtech/dsh-ssh"],
      ["remote-kube", "@zlink-cloudtech/dsh-kube"],
    ])
  })
  assert.ok(result.failures.some((failure) => failure.includes("reuses the row id of @zlink-cloudtech/dsh-ssh")))
})

test("a duplicated aggregate row id is reported", async () => {
  const result = await inspectSpec((spec) => {
    const aggregate = aggregateAt(spec)
    aggregate[2] = patchText([
      ["remote-shell", "@zlink-cloudtech/dsh-remote-panel"],
      ["remote-ssh", "@zlink-cloudtech/dsh-ssh"],
      ["remote-ssh", "@zlink-cloudtech/dsh-kube"],
    ])
  })
  assert.ok(result.failures.some((failure) => failure.includes("row id remote-ssh is inserted twice")))
})

test("a drifted DSH engine range is reported", async () => {
  const result = await inspectSpec((spec) => {
    capabilityAt(spec, "dsh-kube")[1].dsh.engines.dsh = ">=0.3.0"
  })
  assert.ok(result.failures.some((failure) => failure.includes("@zlink-cloudtech/dsh-kube") && failure.includes("align them")))
})

test("a capability patch with two rows is reported", async () => {
  const result = await inspectSpec((spec) => {
    capabilityAt(spec, "dsh-ssh")[2] = patchText([
      ["ssh", "@zlink-cloudtech/dsh-ssh"],
      ["ssh-extra", "@zlink-cloudtech/dsh-ssh"],
    ])
  })
  assert.ok(result.failures.some((failure) => failure.includes("must insert exactly one row")))
})

test("an aggregate that declares no bundle is reported", async () => {
  const result = await inspectSpec((spec) => {
    delete aggregateAt(spec)[1].dsh.bundle
  })
  assert.ok(result.failures.some((failure) => failure.includes("declares no dsh.bundle.patch")))
})
