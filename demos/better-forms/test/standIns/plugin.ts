import { fileURLToPath } from "node:url"
import { normalizePath, type Plugin } from "vite-plus"

const here = (path: string) => normalizePath(fileURLToPath(new URL(path, import.meta.url)))

const packages = new Map([
  ["@tanstack/react-start", here("start.ts")],
  ["@tanstack/react-start/server", here("startServer.ts")],
  ["void", here("void.ts")],
  ["void/db", here("voidDb.ts")],
  ["void/env", here("voidEnv.ts")],
  ["void/storage", here("voidStorage.ts")],
  ["@better-apps/webhooks", here("webhooks.ts")],
  ["@schema", here("../../db/schema.ts")]
])

/**
 * Runs the whole app in one place, in a test or a story. Server functions run where they're called, as whoever is
 * looking, on a database in memory. Everything else is the app's own: its server's code, its accounts and its features.
 */
export const standIns = (): Plugin => ({
  name: "form-builder-stand-ins",
  enforce: "pre",
  resolveId: (source, importer) => {
    const standIn = packages.get(source)
    // One that adds to what it stands in for gets the real one.
    return standIn === importer ? undefined : standIn
  }
})
