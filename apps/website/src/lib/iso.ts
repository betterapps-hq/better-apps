/** Turns flat shapes into solid blocks seen from an angle. */
import { type Outline, type Point, round, toPoints } from "./geometry.ts"

type Pair = readonly [number, number]

export interface Projection {
  /** Where the flat surface's `flat` point lands on screen. */
  origin: Pair
  /** How far one step to the right moves on screen. */
  across: Pair
  /** How far one step down moves on screen. */
  down: Pair
  flat: Pair
}

export const raise = (view: Projection, height: number): Projection => ({
  ...view,
  origin: [view.origin[0], view.origin[1] - height]
})

export function project({ origin, across, down, flat }: Projection, { x, y }: Point): Point {
  return {
    x: origin[0] + across[0] * (x - flat[0]) + down[0] * (y - flat[1]),
    y: origin[1] + across[1] * (x - flat[0]) + down[1] * (y - flat[1])
  }
}

/** The same projection for an SVG `transform` or a CSS `transform`. */
export function toMatrix(view: Projection): string {
  const corner = project(view, { x: 0, y: 0 })
  const values = [...view.across, ...view.down].map((value) => Math.round(value * 1e5) / 1e5)
  return `matrix(${[...values, round(corner.x), round(corner.y)].join(",")})`
}

/** Darkens a `#RRGGBB` color. */
export function shade(color: string, amount: number): string {
  const channels = [1, 3, 5].map((start) => {
    const value = Math.round(Number.parseInt(color.slice(start, start + 2), 16) * amount)
    return value.toString(16).padStart(2, "0")
  })
  return `#${channels.join("")}`
}

export interface Wall {
  path: string
  fill: string
}

interface WallOptions {
  thickness: number
  /** How far below the top the walls begin, for drawing them in layers. */
  depth?: number
  color: string
  /** Keeps only the walls for which this is true. Gets the middle of the wall's top edge, on the flat surface. */
  where?: (middle: Point) => boolean
}

const shadeSteps = 0.03

/** The sides of a block that face the viewer, each running straight down from the edge of its top. */
export function walls(outline: Outline, view: Projection, { thickness, depth = 0, color, where }: WallOptions): Wall[] {
  const points = toPoints(outline)
  const runs: { tone: number; top: Point[] }[] = []
  let joined = false

  for (const [index, from] of points.entries()) {
    const to = points[(index + 1) % points.length] ?? from
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const start = project(view, from)
    const end = project(view, to)
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
    if (length < 0.01) {
      continue
    }
    if (end.x >= start.x || (where && !where(middle))) {
      joined = false
      continue
    }
    const normal = { x: (to.y - from.y) / length, y: (from.x - to.x) / length }
    const light = 0.76 + 0.12 * Math.max(normal.y, 0) - 0.1 * Math.max(normal.x, 0)
    const tone = Math.round(light / shadeSteps) * shadeSteps
    const last = runs.at(-1)
    if (joined && last?.tone === tone) {
      last.top.push(end)
    } else {
      runs.push({ tone, top: [start, end] })
    }
    joined = true
  }

  return runs.map(({ tone, top }) => {
    const upper = top.map(({ x, y }) => ({ x, y: y + depth }))
    const lower = top.toReversed().map(({ x, y }) => ({ x, y: y + thickness }))
    const corners = [...upper, ...lower].map(({ x, y }) => `${round(x)} ${round(y)}`)
    return { path: `M${corners.join("L")}Z`, fill: shade(color, tone) }
  })
}
