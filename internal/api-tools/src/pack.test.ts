import { spawnSync } from "node:child_process"
import { globSync } from "node:fs"
import { dirname, isAbsolute, resolve } from "node:path"
import { fileURLToPath } from "node:url"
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
  it("type-checks the published query and hook declarations with library checking enabled", () => {
    const compiler = fileURLToPath(new URL("./bin/tsc", import.meta.resolve("typescript/package.json")))
    const sources = globSync("packages/features/*/src/query.ts", { cwd: root })
    expect(sources.length).toBeGreaterThan(0)
    const entries = sources.flatMap((file) => [
      resolve(root, dirname(file), "../dist/query.d.ts"),
      resolve(root, dirname(file), "../dist/react.d.ts")
    ])
    entries.push(resolve(root, "packages/core/query/dist/index.d.ts"))
    const result = spawnSync(
      process.execPath,
      [
        compiler,
        "--ignoreConfig",
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "false",
        "--module",
        "esnext",
        "--target",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--types",
        "node,react",
        ...entries
      ],
      { cwd: root, encoding: "utf8" }
    )
    expect(result.error).toBeUndefined()
    expect(result.stdout + result.stderr).toBe("")
    expect(result.status).toBe(0)
  })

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

  async function bundleHelpers(entry: string) {
    const output = await build({
      configFile: false,
      logLevel: "silent",
      build: {
        write: false,
        minify: false,
        lib: { entry: resolve(import.meta.dirname, "../test", entry), formats: ["es"] }
      }
    })
    const chunks = [output]
      .flat()
      .flatMap((result) => ("output" in result ? result.output : []))
      .filter((item) => item.type === "chunk")
    expect(chunks).toHaveLength(1)
    const [chunk] = chunks
    expect(chunk.imports).toEqual([])
    const included = Object.entries(chunk.modules)
      .filter(([, info]) => info.renderedLength > 0)
      .map(([file]) => file.replaceAll("\\", "/"))
    return { names: chunk.exports.sort(), included }
  }

  it("keeps small helpers free of query, React and date libraries", async () => {
    const { names, included } = await bundleHelpers("tree-shaking.ts")
    expect(names).toEqual([
      "defaultLimits",
      "hoursOn",
      "linkList",
      "listKey",
      "reactionKey",
      "schedulingSubjectTypes",
      "subjectKey"
    ])
    expect(included.filter((file) => /node_modules|\/query\/|\/integrations\/react\//.test(file))).toEqual([])
  })

  it("groups slots by day without bundling recurrence or time zone date classes", async () => {
    const { names, included } = await bundleHelpers("group-by-day.ts")
    expect(names).toEqual(["groupByDay"])
    expect(included.filter((file) => /\/rrule-temporal\/|\/@date-fns\/tz\/date\//.test(file))).toEqual([])
  })
})
