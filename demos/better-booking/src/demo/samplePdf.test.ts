import { describe, expect, it } from "vite-plus/test"
import { samplePdf } from "./samplePdf"

describe("samplePdf", () => {
  it("is about the size asked for, and a reader finds each part where the table says", () => {
    const bytes = samplePdf("Scales (C and G)", 20 * 1024)
    expect(Math.abs(bytes.length - 20 * 1024)).toBeLessThan(200)
    const text = new TextDecoder().decode(bytes)
    expect(text.startsWith("%PDF-")).toBe(true)
    // A bracket ends the words early unless it's escaped.
    expect(text).toContain(String.raw`(Scales \(C and G\)) Tj`)
    const table = Number(/startxref\s+(\d+)/.exec(text)?.[1])
    expect(text.slice(table).startsWith("xref")).toBe(true)
    const offsets = [...text.slice(table).matchAll(/^(\d{10}) 00000 n/gm)].map(([, offset]) => Number(offset))
    expect(offsets.length).toBeGreaterThan(0)
    expect(offsets.map((offset) => text.slice(offset).split("\n")[0])).toEqual(
      offsets.map((_, index) => `${index + 1} 0 obj`)
    )
  })
})
