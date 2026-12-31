import { fileURLToPath } from "node:url"
import { normalizePath, type Plugin } from "vite-plus"

const here = (path: string) => normalizePath(fileURLToPath(new URL(path, import.meta.url)))

const packages = new Map([
  ["@tanstack/react-start", here("start.ts")],
  ["@tanstack/react-start/server", here("startServer.ts")]
])

const modules = new Map(
  [
    "demo/demo.server",
    "server/app.server",
    "server/auth.server",
    "server/organizations.server",
    "server/records.server",
    "server/sendGuestEmail.server",
    "server/url"
  ].map((path) => [here(`../../src/${path}.ts`), here(`${path.split("/")[1]!}.ts`)])
)

/**
 * Runs the app's pages without its server, in a test or a story. Server functions run where they're called, as whoever
 * is looking, and what they'd ask Void and Better Auth for comes from the open page's studio. Everything else is the
 * app's own.
 */
export const standIns = (): Plugin => ({
  name: "booking-stand-ins",
  enforce: "pre",
  async resolveId(source, importer, options) {
    const standIn = packages.get(source)
    if (standIn || !source.startsWith(".")) {
      return standIn
    }
    const found = await this.resolve(source, importer, { ...options, skipSelf: true })
    return found && modules.get(normalizePath(found.id))
  }
})
