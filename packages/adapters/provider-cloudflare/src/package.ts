import { mkdir, writeFile } from "node:fs/promises"
import { builtinModules } from "node:module"
import { join, resolve } from "node:path"
import type { DeploymentPlan } from "better-apps"
import { metadata, ownership, resource } from "./inspect.js"

const output = ".cloudflare/output/v1"
const worker = output + "/workers/default"

export function configuration(plan: DeploymentPlan, databaseId?: string) {
  const name = resource(plan, "app").name
  const needs = plan.requirements
  const text = (value?: string) => ({ type: "text", value })
  return {
    name,
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true, traces: { enabled: true, headSamplingRate: 0.01 } },
    env: {
      [metadata]: text(JSON.stringify(ownership(plan, databaseId))),
      ...(databaseId ? { DB: { type: "d1", id: databaseId } } : {}),
      ...(needs.storage ? { FILES: { type: "r2", name: resource(plan, "storage").name } } : {}),
      ...(needs.rooms
        ? {
            COLLABORATION_ROOM: { type: "durable-object", worker: name, exportName: "CollaborationRoom" },
            BETTER_APPS_ROOM_KEY: { type: "secret" }
          }
        : {}),
      ...(needs.webhookKey ? { BETTER_APPS_WEBHOOK_KEY: { type: "secret" } } : {}),
      ...(needs.hostnames
        ? {
            CLOUDFLARE_API_TOKEN: { type: "secret" },
            CLOUDFLARE_ZONE: text(process.env.CLOUDFLARE_ZONE),
            CLOUDFLARE_ZONE_ID: text(process.env.CLOUDFLARE_ZONE_ID),
            CLOUDFLARE_CNAME_TARGET: text(process.env.CLOUDFLARE_CNAME_TARGET)
          }
        : {})
    },
    ...(needs.rooms ? { exports: { CollaborationRoom: { type: "durable-object", storage: "sqlite" } } } : {}),
    triggers: plan.resources
      .filter((r) => r.key === "events" || r.key === "sweep")
      .map((r) => ({ type: "scheduled", schedule: r.name })),
    manifest: { type: "complete", mainModule: "index.mjs", modules: { "index.mjs": { type: "esm" } } }
  }
}

export async function writeConfig(directory: string, plan: DeploymentPlan, databaseId?: string) {
  await writeFile(join(directory, output, "config.json"), JSON.stringify({ buildContext: { isPreview: false } }))
  await writeFile(join(directory, worker, "worker.config.json"), JSON.stringify(configuration(plan, databaseId)))
}

/** Build an isolated Worker. The CLI, filesystem, credentials and provisioning code stay in Node. */
export async function bundle(directory: string, configPath: string, plan: DeploymentPlan) {
  const { build } = await import("vite-plus")
  const input = join(directory, "entry.mjs")
  const bundle = join(directory, worker, "bundle")
  await mkdir(bundle, { recursive: true })
  const room = plan.requirements.rooms
    ? `
export { CollaborationRoom } from "${import.meta.resolve("@better-apps/collaboration/cloudflare")}"
import { upgradeRoom } from "${import.meta.resolve("@better-apps/collaboration/cloudflare")}"
`
    : ""
  await writeFile(
    input,
    `import * as config from ${JSON.stringify(resolve(configPath).replaceAll("\\", "/"))}
const app = Reflect.get(config,"app") ?? Reflect.get(config,"default")
${room}
export default {
  async fetch(request, env, context) {
    if (new URL(request.url).pathname === "/healthz") {
      if (!app.api) throw new Error("Failed to load app features.")
      return new Response("OK", { headers: { "cache-control": "no-store" } })
    }
    ${room ? 'if (new URL(request.url).pathname.startsWith("/rooms/")) return upgradeRoom(env.COLLABORATION_ROOM, request, new URL(request.url).origin)' : ""}
    return app.handler(request, { waitUntil: work => context.waitUntil(work) })
  },
  async scheduled(event) {
    if (event.cron === "* * * * *") {
      const report = await app.deliverEvents()
      if (report.failed) throw new Error("Some events failed to deliver.")
    } else if (event.cron === "*/15 * * * *") {
      for (let i = 0; i < 3; i++) if ((await app.api.attachments.sweep()).done) break
    }
  }
}
`
  )
  await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: "error",
    resolve: { conditions: ["workerd", "worker", "import", "module"] },
    plugins: [
      {
        name: "better-apps-cloudflare",
        enforce: "pre",
        resolveId(source, importer) {
          if (source === "./controls.js" && importer?.replaceAll("\\", "/").includes("/provider-cloudflare/")) {
            return "\0better-apps-worker-bindings"
          }
        },
        load(id) {
          if (id === "\0better-apps-worker-bindings") {
            return 'import { env } from "cloudflare:workers"; export const controls = () => ({}); export const workerBindings = () => env'
          }
        }
      }
    ],
    build: {
      target: "es2024",
      outDir: bundle,
      minify: true,
      rolldownOptions: {
        input,
        external: (id) => id.startsWith("node:") || id.startsWith("cloudflare:") || builtinModules.includes(id),
        preserveEntrySignatures: "strict",
        output: { format: "es", entryFileNames: "index.mjs", codeSplitting: false }
      }
    }
  })
}
