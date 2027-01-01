// Compare Better Auth's forked sources and adapter tests with the base release in upstream.json.
// Usage: pnpm upstream:changes [version] [--update]
// --update records the release as the new base. Run it once its changes are ported.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { posix } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

interface Upstream {
  repository: string
  package: string
  version: string
  revision: string
  testSuites: { include: string[]; review: string[] }[]
  files: Record<string, { forks: string[]; sha256: string }>
}

interface Tree {
  truncated: boolean
  tree: { type: string; path: string; sha: string }[]
}

// Compare file contents in both trees so a new regression file is visible before anyone knows its name.
export function compareTests(suites: Upstream["testSuites"], base: Tree, target: Tree) {
  function files(snapshot: Tree) {
    if (snapshot.truncated) {
      throw new Error("GitHub returned an incomplete file list. Cannot compare adapter tests.")
    }
    return new Map(snapshot.tree.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]))
  }
  const before = files(base)
  const after = files(target)
  const paths = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .sort()
  return suites.flatMap(({ include, review }) => {
    const changed = paths.filter((path) => include.some((pattern) => posix.matchesGlob(path, pattern)))
    if (!changed.length) {
      return []
    }
    return [
      {
        review,
        changes: changed.map((path) => {
          if (!before.has(path)) {
            return `added ${path}`
          }
          if (!after.has(path)) {
            return `removed ${path}`
          }
          return `changed ${path}`
        })
      }
    ]
  })
}

async function get(url: string) {
  const response = await fetch(url, { headers: { "User-Agent": "better-apps-upstream" } })
  if (!response.ok) {
    throw new Error(`${response.status}: ${url}`)
  }
  return response
}

const hash = (text: string) => createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex")

if (import.meta.main) {
  const manifestPath = fileURLToPath(new URL("../upstream.json", import.meta.url))
  const upstream = JSON.parse(readFileSync(manifestPath, "utf8")) as Upstream
  const repository = new URL(upstream.repository).pathname.slice(1)
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { update: { type: "boolean", default: false } }
  })
  const version =
    positionals[0] ??
    ((await (await get(`https://registry.npmjs.org/${upstream.package}/latest`)).json()) as { version: string }).version
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Expected a stable release version such as 1.7.14, not ${version}`)
  }
  let ref = (await (await get(`https://api.github.com/repos/${repository}/git/ref/tags/v${version}`)).json()) as {
    object: { sha: string; type: string; url: string }
  }
  while (ref.object.type === "tag") {
    ref = (await (await get(ref.object.url)).json()) as typeof ref
  }
  const revision = ref.object.sha
  const tree = async (sha: string) => {
    const response = await get(`https://api.github.com/repos/${repository}/git/trees/${sha}?recursive=1`)
    return (await response.json()) as Tree
  }
  const [base, target] = await Promise.all([tree(upstream.revision), tree(revision)])
  const suites = compareTests(upstream.testSuites, base, target)

  const changed: string[] = []
  const missing: string[] = []
  const files: Upstream["files"] = {}
  for (const [path, file] of Object.entries(upstream.files)) {
    const response = await fetch(`https://raw.githubusercontent.com/${repository}/${revision}/${path}`)
    if (response.status === 404) {
      missing.push(`  ${path} (forked into ${file.forks.join(", ")})`)
      continue
    }
    if (!response.ok) {
      throw new Error(`${response.status}: ${path}`)
    }
    const sha256 = hash(await response.text())
    files[path] = { ...file, sha256 }
    if (sha256 !== file.sha256) {
      changed.push(`  ${path} (forked into ${file.forks.join(", ")})`)
    }
  }

  const range = `Better Auth ${upstream.version} and ${version}`
  if (!changed.length && !missing.length && !suites.length) {
    process.stdout.write(`The tracked sources and tests are the same in ${range}.\n`)
  } else {
    if (changed.length) {
      process.stdout.write(`Changed between ${range}:\n${changed.join("\n")}\n`)
    }
    if (missing.length) {
      process.stdout.write(`Moved or removed in ${version}:\n${missing.join("\n")}\n`)
    }
    for (const suite of suites) {
      process.stdout.write(`Tests for ${suite.review.join(", ")} (Better Auth ${upstream.version} to ${version})\n`)
      for (const change of suite.changes) {
        process.stdout.write(`  ${change}\n`)
      }
    }
    process.stdout.write(`Compare: ${upstream.repository}/compare/${upstream.revision}...${revision}\n`)
  }

  if (values.update) {
    if (missing.length) {
      throw new Error("Point upstream.json at the files' new paths before recording a new base.")
    }
    writeFileSync(manifestPath, JSON.stringify({ ...upstream, version, revision, files }, null, 2) + "\n")
    process.stdout.write(`Recorded Better Auth ${version} (${revision}) as the base.\n`)
  }
}
