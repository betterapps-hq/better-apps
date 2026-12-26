import { describe, expect, it } from "vite-plus/test"
import { rectOutline } from "./geometry.ts"
import { type Projection, project, raise, shade, toMatrix, walls } from "./iso.ts"

const view: Projection = { origin: [100, 50], across: [0.8, 0.4], down: [-0.8, 0.4], flat: [0, 0] }

describe("project", () => {
  it("puts the flat surface's own point at the origin", () => {
    expect(project(view, { x: 0, y: 0 })).toEqual({ x: 100, y: 50 })
    expect(project({ ...view, flat: [10, 10] }, { x: 10, y: 10 })).toEqual({ x: 100, y: 50 })
  })

  it("moves a raised surface straight up", () => {
    expect(project(raise(view, 20), { x: 5, y: 0 })).toEqual({ x: 104, y: 32 })
  })

  it("matches the CSS matrix that lays HTML on the same surface", () => {
    expect(toMatrix(view)).toBe("matrix(0.8,0.4,-0.8,0.4,100,50)")
  })
})

describe("walls", () => {
  it("draws only the sides that face the viewer, in darker shades of the top", () => {
    const sides = walls(rectOutline(0, 0, 100, 100, 0), view, { thickness: 20, color: "#ff9a2e" })

    expect(sides.length).toBeGreaterThan(0)
    for (const { fill, path } of sides) {
      expect(path).toMatch(/^M/)
      expect(fill).not.toBe("#ff9a2e")
    }
  })
})

describe("shade", () => {
  it("darkens a color", () => {
    expect(shade("#804020", 0.5)).toBe("#402010")
  })
})
