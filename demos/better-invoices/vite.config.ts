import { resolve } from "node:path"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, lazyPlugins } from "vite-plus"
import { isHosted } from "./src/deployment-mode"
export default defineConfig(({ mode }) => {
  const src = resolve(import.meta.dirname, "src").replaceAll("\\", "/") + "/"
  const hosted = isHosted(mode)
  return {
    // `@buildkitgg/shadcn` is generated inside this app, but the hoisted Buildkit packages built on it sit at the repo
    // root, where they can't find it. Resolve it from the app for everyone.
    resolve: { dedupe: ["@buildkitgg/shadcn"] },
    // The generated components import their own CSS, which Node can't load, so server rendering bundles them and the
    // Buildkit packages built on them.
    ssr: { noExternal: hosted ? true : [/^@buildkitgg\/shadcn/] },
    plugins: lazyPlugins(() => [
      {
        name: "invoice-postgres",
        enforce: "pre",
        resolveId(source, importer) {
          if (!hosted || !importer?.replaceAll("\\", "/").startsWith(src)) {
            return
          }
          if (/(^|\/)database\.server(\.ts)?$/.test(source)) {
            return resolve(import.meta.dirname, "src/db/postgres.server.ts")
          }
          if (source === "./columns") {
            return resolve(import.meta.dirname, "src/db/postgres-columns.ts")
          }
          return undefined
        }
      },
      tanstackStart({ router: { quoteStyle: "double", semicolons: false } }),
      react({ compiler: true })
    ])
  }
})
