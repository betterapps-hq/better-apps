// A browser's page in Node. The site runs beside it, so requests and what they carry stay Node's own: happy-dom's leave
// out cookies, which the site reads.
import { builtinEnvironments, type Environment } from "vite-plus/test/runtime"

const nodes = [
  "AbortController",
  "AbortSignal",
  "Blob",
  "File",
  "FormData",
  "Headers",
  "Request",
  "Response",
  "URL",
  "URLSearchParams",
  "fetch"
] as const

export default {
  name: "browser-and-site",
  // Packages load as they do on the site. The browser's own code is the same there.
  viteEnvironment: "ssr",
  async setup(global: Record<string, unknown>, options) {
    const kept = nodes.map((name) => [name, global[name]] as const)
    const page = await builtinEnvironments["happy-dom"].setup(global, options)
    for (const [name, value] of kept) {
      Object.defineProperty(global, name, { value, configurable: true, writable: true })
    }
    // Uploads go through `fetch` where there isn't one, and so reach the site.
    delete global.XMLHttpRequest
    return page
  }
} satisfies Environment
