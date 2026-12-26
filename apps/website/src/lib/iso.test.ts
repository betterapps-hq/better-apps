import { describe, expect, it } from "vite-plus/test"
import { type Point, pieceOutline, rectOutline } from "./geometry.ts"
import { type Projection, cutWalls, project, raise, shade, toMatrix, walls } from "./iso.ts"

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

/** The corners of each closed shape in SVG path data made of straight lines. */
const shapesIn = (path: string): Point[][] =>
  [...path.matchAll(/M([^Z]+)Z/g)].map(([, corners = ""]) =>
    corners.split("L").map((corner) => {
      const [x = 0, y = 0] = corner.split(" ").map(Number)
      return { x, y }
    })
  )

const isInside = (path: string, { x, y }: Point) =>
  shapesIn(path).some((corners) => {
    const crossings = corners.filter((from, index) => {
      const to = corners[(index + 1) % corners.length] ?? from
      return from.y > y !== to.y > y && x < from.x + ((to.x - from.x) * (y - from.y)) / (to.y - from.y)
    })
    return crossings.length % 2 === 1
  })

describe("cutWalls", () => {
  const piece = {
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    right: [{ kind: "tab", at: 60 } as const],
    left: [{ kind: "socket", at: 60 } as const]
  }
  const outline = pieceOutline(piece, { corner: 14, knob: 19, neck: 11, socket: 25, gap: 6 })
  const thickness = 26
  const cuts = cutWalls(outline, view, { thickness, color: "#ff9a2e" })

  /** The middle of each step along the top edge of a wall. The other half of its corners are the bottom edge. */
  const topEdge = (path: string) =>
    shapesIn(path).flatMap((corners) => {
      const top = corners.slice(0, corners.length / 2)
      return top.slice(1).map((to, index) => ({
        x: (to.x + (top[index]?.x ?? 0)) / 2,
        y: (to.y + (top[index]?.y ?? 0)) / 2
      }))
    })

  it("draws every side once", () => {
    const paths = cuts.flatMap((cut) => cut.walls.map(({ path }) => path))
    const whole = walls(outline, view, { thickness, color: "#ff9a2e" }).map(({ path }) => path)

    expect(paths.toSorted()).toEqual(whole.toSorted())
  })

  it("shows a side above the surface and hides it below, also around the knob and its hole", () => {
    for (const { walls: sides, above } of cuts) {
      for (const { x, y } of sides.flatMap(({ path }) => topEdge(path))) {
        for (const height of [1, 10, 60]) {
          expect(isInside(above, { x, y: y - height })).toBe(true)
        }
        for (const depth of [1, 10, thickness]) {
          expect(isInside(above, { x, y: y + depth })).toBe(false)
        }
      }
    }
  })
})

describe("shade", () => {
  it("darkens a color", () => {
    expect(shade("#804020", 0.5)).toBe("#402010")
  })
})
