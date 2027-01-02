import { globSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"
import { build } from "vite-plus"
import { describe, expect, it } from "vite-plus/test"

const root = resolve(import.meta.dirname, "../../..")

// Follow shared chunks as a consumer would. Keep third-party packages external so we can
// check the boundary without running database drivers or needing a browser.
async function dependencies(...patterns: string[]) {
  const entries = globSync(patterns, { cwd: root }).map((file) => resolve(root, file))
  expect(entries.length).toBeGreaterThan(0)
  const imports = new Set<string>()
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      rolldownOptions: {
        input: entries,
        preserveEntrySignatures: "strict",
        external(id) {
          if (id.startsWith(".") || isAbsolute(id)) {
            return false
          }
          imports.add(id)
          return true
        }
      }
    }
  })
  return Array.from(imports).sort()
}

describe("packed libraries", () => {
  it("keeps server dependencies out of browser entry points", async () => {
    const imports = await dependencies(
      "packages/features/*/dist/{client,dom,http,query,react}.js",
      "packages/core/better-apps/dist/client.js",
      "packages/core/query/dist/index.js",
      "packages/integrations/react/dist/index.js",
      "packages/integrations/uploadcn/dist/{index,react}.js",
      "packages/adapters/queue-aws/dist/client.js"
    )
    expect(
      imports.filter((id) =>
        /^(better-apps$|node:|cloudflare:|@better-apps\/(?:core|database-)|drizzle-orm|zod)/.test(id)
      )
    ).toEqual([])
  })

  it("keeps React out of framework-independent clients, queries and server code", async () => {
    const imports = await dependencies(
      "packages/features/*/dist/{index,client,dom,http,query,room,sources,verify}.js",
      "packages/core/*/dist/*.js",
      "packages/adapters/*/dist/*.js"
    )
    expect(
      imports.filter((id) => /^(react|react-dom|@tanstack\/react-query|@better-apps\/react)(\/|$)|\/react$/.test(id))
    ).toEqual([])
  })

  it("tree-shakes query and React setup when importing small helpers", async () => {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      build: {
        write: false,
        minify: false,
        lib: { entry: resolve(import.meta.dirname, "../test/tree-shaking.ts"), formats: ["es"] }
      }
    })
    const chunks = [output]
      .flat()
      .flatMap((result) => ("output" in result ? result.output : []))
      .filter((item) => item.type === "chunk")
    expect(chunks).toHaveLength(1)
    const [chunk] = chunks
    expect(chunk.exports.sort()).toEqual(["linkList", "subjectKey"])
    expect(chunk.imports).toEqual([])
    const included = Object.entries(chunk.modules)
      .filter(([, info]) => info.renderedLength > 0)
      .map(([file]) => file)
    expect(included.filter((file) => /node_modules|\/query\/|\/integrations\/react\//.test(file))).toEqual([])
  })
})
