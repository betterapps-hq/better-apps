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
  color: string
}

interface Edge {
  start: Point
  end: Point
  /** How much light it gets, as a share of what the top gets. */
  tone: number
}

const shadeSteps = 0.03

/** The edges of a block's top that face the viewer, as unbroken rows that each run from right to left on screen. */
function facingEdges(outline: Outline, view: Projection): Edge[][] {
  const points = toPoints(outline)
  const rows: Edge[][] = []
  let isJoined = false

  for (const [index, from] of points.entries()) {
    const to = points[(index + 1) % points.length] ?? from
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    if (length < 0.01) {
      continue
    }
    const start = project(view, from)
    const end = project(view, to)
    if (end.x >= start.x) {
      isJoined = false
      continue
    }
    const normal = { x: (to.y - from.y) / length, y: (from.x - to.x) / length }
    const light = 0.76 + 0.12 * Math.max(normal.y, 0) - 0.1 * Math.max(normal.x, 0)
    const edge = { start, end, tone: Math.round(light / shadeSteps) * shadeSteps }
    if (isJoined) {
      rows.at(-1)?.push(edge)
    } else {
      rows.push([edge])
    }
    isJoined = true
  }
  return rows
}

function rowWalls(row: Edge[], { thickness, color }: WallOptions): Wall[] {
  const runs: { tone: number; top: Point[] }[] = []
  for (const { start, end, tone } of row) {
    const last = runs.at(-1)
    if (last?.tone === tone) {
      last.top.push(end)
    } else {
      runs.push({ tone, top: [start, end] })
    }
  }
  return runs.map(({ tone, top }) => {
    const lower = top.toReversed().map(({ x, y }) => ({ x, y: y + thickness }))
    return { path: toPolygon([...top, ...lower]), fill: shade(color, tone) }
  })
}

const toPolygon = (corners: Point[]) => `M${corners.map(({ x, y }) => `${round(x)} ${round(y)}`).join("L")}Z`

/** The sides of a block that face the viewer, each running straight down from the edge of its top. */
export const walls = (outline: Outline, view: Projection, options: WallOptions): Wall[] =>
  facingEdges(outline, view).flatMap((row) => rowWalls(row, options))

export interface CutWalls {
  walls: Wall[]
  /** The part of the screen above the surface, as SVG path data. */
  above: string
}

/** Higher than any piece is lifted. */
const sky = 300

/** Room beside a row for the line around its walls. */
const margin = 0.5

/**
 * The sides of a block that sinks into the surface it lies on, with the area that each shows in. While the block is up,
 * its sides hide what's behind them. Once they go down, the surface in front hides them. The line between the two is
 * the edge the block had before it was lifted, so clipping to `above` is exact at any height. Rows that are above one
 * another on screen need an area each.
 */
export function cutWalls(outline: Outline, view: Projection, options: WallOptions): CutWalls[] {
  const groups: { rows: Edge[][]; spans: Pair[] }[] = []
  for (const row of facingEdges(outline, view)) {
    const [right, left] = [row[0]?.start.x ?? 0, row.at(-1)?.end.x ?? 0]
    const span = [left - margin, right + margin] as const
    const group = groups.find(({ spans }) => spans.every(([from, to]) => span[1] <= from || span[0] >= to))
    if (group) {
      group.rows.push(row)
      group.spans.push(span)
    } else {
      groups.push({ rows: [row], spans: [span] })
    }
  }
  return groups.map(({ rows }) => ({
    walls: rows.flatMap((row) => rowWalls(row, options)),
    above: rows.map(areaAbove).join("")
  }))
}

function areaAbove(row: Edge[]): string {
  const [first, last] = [row[0], row.at(-1)]
  if (!first || !last) {
    return ""
  }
  const right = { x: first.start.x + margin, y: first.start.y }
  const left = { x: last.end.x - margin, y: last.end.y }
  const edge = [right, first.start, ...row.map(({ end }) => end), left]
  return toPolygon([...edge, { x: left.x, y: left.y - sky }, { x: right.x, y: right.y - sky }])
}
