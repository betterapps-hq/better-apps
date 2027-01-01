import { readdir, readFile } from "node:fs/promises"
import { extname, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const types = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".json": "application/json"
}

// Only serve files the client build actually emitted. Never resolve a request path against the server directory.
export async function site() {
  const { default: entry } = await import(pathToFileURL(resolve("server/server.js")).href)
  const app = await entry.application()
  if (process.argv[2] !== "serve") {
    return app
  }
  const assets = new Map()
  for (const file of await readdir("client", { recursive: true, withFileTypes: true })) {
    const type = types[extname(file.name)]
    if (!file.isFile() || !type) {
      continue
    }
    const path = resolve(file.parentPath, file.name)
    assets.set(path.slice(resolve("client").length).replaceAll("\\", "/"), { path, type })
  }
  return {
    deployment: app.deployment,
    api: app.api,
    async handler(request, context) {
      const { pathname } = new URL(request.url)
      const asset = assets.get(pathname)
      if (asset && (request.method === "HEAD" || request.method === "GET")) {
        return new Response(request.method === "HEAD" ? null : await readFile(asset.path), {
          headers: {
            "Content-Type": asset.type,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=3600"
          }
        })
      }
      if (pathname === "/_better-apps/presence") {
        return app.handler(request, context)
      }
      return entry.fetch(request)
    }
  }
}
