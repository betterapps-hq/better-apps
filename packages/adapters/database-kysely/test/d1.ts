import { generateTables } from "@better-apps/cli"
import type { DatabaseSchema } from "@better-apps/core"
import { Miniflare } from "miniflare"
import { d1Adapter } from "../src/index.js"

export async function generatedD1(schema: DatabaseSchema) {
  const runtime = new Miniflare({
    workers: [
      {
        config: {
          name: "adapter",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } },
          env: { DB: { type: "d1", id: "adapter" } }
        }
      }
    ]
  })
  try {
    const binding = await runtime.getD1Database("DB")
    const { code } = await generateTables({ database: d1Adapter(binding), tables: schema })
    await binding.batch(
      code!
        .split(";")
        .filter((s) => s.trim())
        .map((s) => binding.prepare(s))
    )

    return {
      binding,
      open: (generateId?: (table: string) => string) => d1Adapter(binding, { generateId })({ schema }),
      close: () => runtime.dispose()
    }
  } catch (error) {
    await runtime.dispose()
    throw error
  }
}
