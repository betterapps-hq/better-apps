// Runs in Cloudflare's own runtime, on this computer. Its tracing is there but off, so what it records can't be seen.
import { join } from "node:path"
import { Miniflare } from "miniflare"
import { build } from "vite"
import { expect, it } from "vite-plus/test"

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    ssr: { noExternal: true, target: "webworker" },
    build: {
      write: false,
      minify: false,
      ssr: join(import.meta.dirname, "../test/worker.ts"),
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

it("records with the tracing of Cloudflare Workers, which takes every span and gets in nothing's way", async () => {
  const contents = await bundle()
  expect(contents).not.toMatch(/(?:from|import|require\()\s*["']node:/)
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "app",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents } } }
        }
      }
    ]
  })
  try {
    const response = await miniflare.dispatchFetch("http://localhost/")
    expect(await response.json()).toEqual({
      count: 1,
      failure: "RangeError: No.",
      errors: [],
      started: ["notes.add", "create btap_notes_note", "count btap_notes_note", "notes.fail", "count btap_notes_note"]
    })
  } finally {
    await miniflare.dispose()
  }
}, 120_000)
