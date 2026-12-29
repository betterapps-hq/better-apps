// Runs the test Worker in Miniflare, which has Cloudflare's own runtime inside.
import { join } from "node:path"
import { Miniflare } from "miniflare"
import { build } from "vite"

/** Bundles the Worker as Wrangler does. Nothing of Node is kept apart, so an import of it would fail here. */
export async function bundleWorker(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    ssr: { noExternal: true, target: "webworker" },
    build: {
      write: false,
      minify: false,
      ssr: join(import.meta.dirname, "worker.ts"),
      rollupOptions: { external: [/^node:/], output: { codeSplitting: false } }
    }
  })
  const [output] = Array.isArray(result) ? result : [result]
  const [chunk] = output && "output" in output ? output.output : []
  if (chunk?.type !== "chunk") {
    throw new Error("The test Worker didn't build.")
  }
  return chunk.code
}

/** Starts the Worker, with some compatibility flags. */
export async function startWorker(contents: string, compatibilityFlags: string[]) {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "webhooks",
          compatibilityDate: "2026-12-01",
          compatibilityFlags,
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents } } }
        }
      }
    ]
  })
  await miniflare.ready
  return {
    call: async (
      call: string,
      input: { url?: string; timeoutMs?: number; maxAnswerBytes?: number } = {}
    ): Promise<unknown> => {
      const body = JSON.stringify({ call, url: "https://example.com/", timeoutMs: 5000, ...input })
      return (await miniflare.dispatchFetch("http://localhost/", { method: "POST", body })).json()
    },
    stop: async () => miniflare.dispose()
  }
}
