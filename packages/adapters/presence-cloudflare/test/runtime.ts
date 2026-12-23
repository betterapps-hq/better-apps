// Runs the test Worker in Miniflare, which has Cloudflare's own runtime inside.
import { join } from "node:path"
import { Miniflare } from "miniflare"
import { build } from "vite"

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    ssr: { noExternal: true, target: "webworker" },
    build: {
      write: false,
      minify: false,
      ssr: join(import.meta.dirname, "worker.ts"),
      rollupOptions: { external: [/^(?:cloudflare|node):/], output: { codeSplitting: false } }
    }
  })
  const [output] = Array.isArray(result) ? result : [result]
  const [chunk] = output && "output" in output ? output.output : []
  if (chunk?.type !== "chunk") {
    throw new Error("The test Worker didn't build.")
  }
  return chunk.code
}

/** Starts the Worker. */
export async function startWorker() {
  const contents = await bundle()
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "rooms",
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents } } },
          env: { PRESENCE_ROOM: { type: "durable-object", worker: "rooms", exportName: "PresenceRoom" } },
          exports: { PresenceRoom: { type: "durable-object", storage: "sqlite" } }
        }
      }
    ]
  })
  const url = (await miniflare.ready).href.replace(/\/$/, "")
  return {
    miniflare,
    url,
    /** Makes a room lose its memory with its connections still open, as when it sleeps. Takes about five seconds. */
    sleep: async (name: string) =>
      miniflare.unsafeEvictDurableObject("rooms", "PresenceRoom", { name, webSockets: "hibernate" })
  }
}
