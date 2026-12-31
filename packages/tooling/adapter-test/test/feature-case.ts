import type { DatabaseAdapter } from "@better-apps/core"
import { expect, it } from "vite-plus/test"
import { measureFeatures } from "./feature-performance.js"

export function featureCase(name: string, open: () => DatabaseAdapter) {
  it(
    "full feature workload " + name,
    async () => {
      expect(await measureFeatures(open(), name)).toMatchObject({ models: 36, rows: 255048 })
    },
    600000
  )
}
