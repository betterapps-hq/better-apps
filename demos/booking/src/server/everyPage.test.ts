import { describe, expect, it } from "vite-plus/test"
import { everyPage } from "./everyPage"

describe("everyPage", () => {
  it("reads on until there’s no next page, in order", async () => {
    const pages: Record<string, { found: string[]; cursor: string | null }> = {
      start: { found: ["Ada", "Grace"], cursor: "2" },
      2: { found: ["Omar"], cursor: "3" },
      3: { found: [], cursor: null }
    }
    expect(await everyPage(async (cursor = "start") => pages[cursor]!)).toEqual([
      pages["start"],
      pages["2"],
      pages["3"]
    ])
  })
})
