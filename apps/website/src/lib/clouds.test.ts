import { describe, expect, it } from "vite-plus/test"
import { cloudRow, mix } from "./clouds.ts"

const row = { size: 120, height: 400, seed: 3, lit: "#ffffff", shade: "#b3c8f5", low: "#ffffff" }

interface Shape {
  left: number
  top: number
  side: number
}

function shapesOf(svg: string): Shape[] {
  const shapes = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)"/g)]
  return shapes.map(([, left, top, side]) => ({ left: Number(left), top: Number(top), side: Number(side) }))
}

describe("cloudRow", () => {
  it("repeats without a seam: what is cut off on one side continues on the other", () => {
    const { svg, width } = cloudRow(row)
    const shapes = shapesOf(svg)
    const cut = shapes.filter(({ left, side }) => left < width && left + side > width)

    expect(cut.length).toBeGreaterThan(0)
    for (const { left, top, side } of cut) {
      const rest = shapes.find((shape) => Math.abs(shape.left - (left - width)) < 0.05 && shape.side === side)
      expect(rest?.top).toBeCloseTo(top, 0)
    }
  })

  it("draws the same clouds on every build, and others for another seed", () => {
    expect(cloudRow(row).svg).toBe(cloudRow(row).svg)
    expect(cloudRow({ ...row, seed: 4 }).svg).not.toBe(cloudRow(row).svg)
  })
})

describe("mix", () => {
  it("goes from one color to the other", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000")
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080")
    expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff")
  })
})
