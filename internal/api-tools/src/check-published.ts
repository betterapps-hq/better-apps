import { json } from "node:stream/consumers"

type Workspace = { name: string; private?: boolean }

/** npm can only grant CI permission to publish a package after its first release. */
export async function checkPublished(workspaces: Workspace[], request: typeof fetch = fetch) {
  const packages = workspaces.filter((pkg) => !pkg.private)
  const results = await Promise.all(
    packages.map(async ({ name }) => {
      const url = `https://registry.npmjs.org/${encodeURIComponent(name)}`
      const response = await request(url, {
        headers: { Accept: "application/vnd.npm.install-v1+json" },
        signal: AbortSignal.timeout(15_000)
      })
      if (response.status === 404) {
        return name
      }
      if (!response.ok) {
        throw new Error(`Could not check ${name} on npm (HTTP ${response.status}).`)
      }
      const { versions } = (await response.json()) as { versions: Record<string, unknown> }
      // npm may reserve the name with a placeholder before a staged package is approved.
      return Object.keys(versions).some((version) => version !== "0.0.0-stage") ? undefined : name
    })
  )
  const missing = results.filter((name) => name !== undefined)
  if (missing.length) {
    throw new Error(
      `No public npm release found for ${missing.join(", ")}. Keep new packages private until you publish the first version and set up trusted publishing. See docs/releases.md.`
    )
  }
}

if (import.meta.main) {
  await checkPublished((await json(process.stdin)) as Workspace[])
}
