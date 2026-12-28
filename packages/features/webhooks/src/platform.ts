/** A place where webhooks can make its own requests. */
export type Platform = "node" | "workers"

const neededFlag = "global_fetch_strictly_public"

type WorkersGlobals = { Cloudflare?: { compatibilityFlags?: Readonly<Record<string, boolean>> } }

/**
 * Finds out where the app runs, or `null` for anywhere else. On Workers it also needs the flag that sends requests to
 * the app's own zone past Cloudflare's checks, like anyone else's.
 */
export function findPlatform(): Platform | null {
  const { navigator, process } = globalThis
  // Workers comes first, since its Node compatibility has a `process` with a Node version too.
  if (navigator?.userAgent === "Cloudflare-Workers") {
    const { Cloudflare } = globalThis as WorkersGlobals
    if (Cloudflare?.compatibilityFlags?.[neededFlag] !== true) {
      throw new Error(
        `Webhooks needs "compatibility_flags": ["${neededFlag}"] in this Worker's configuration, so nobody can make it send requests past Cloudflare's own checks.`
      )
    }
    return "workers"
  }
  const versions = process?.versions
  return versions?.node && !versions["bun"] && !versions["deno"] ? "node" : null
}
