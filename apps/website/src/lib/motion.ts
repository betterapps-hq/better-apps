import { type Point, round } from "./geometry.ts"
/** Builds CSS keyframes from motion that is easier to describe as a function of time. */
import { type Projection, project } from "./iso.ts"

const clamp = (value: number) => Math.min(1, Math.max(0, value))

function smoothstep(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** Starts and stops gently, the way a hand does. */
function handEase(value: number): number {
  const t = clamp(value)
  return t ** 3 * (10 - 15 * t + 6 * t * t)
}

interface Frame {
  at: number
  values: number[]
}

/** Keeps only the frames that a straight line between their neighbors can't stand in for. */
function thin(frames: Frame[], tolerance: number[]): Frame[] {
  const kept: Frame[] = []
  let start = 0
  while (start < frames.length - 1) {
    const from = frames[start]
    if (!from) {
      break
    }
    kept.push(from)
    let end = start + 1
    for (let next = start + 2; next < frames.length; next++) {
      const to = frames[next]
      if (!to) {
        break
      }
      const isStraight = frames.slice(start + 1, next).every((frame) => {
        const share = (frame.at - from.at) / (to.at - from.at)
        return frame.values.every((value, index) => {
          const a = from.values[index] ?? 0
          const b = to.values[index] ?? 0
          return Math.abs(a + (b - a) * share - value) <= (tolerance[index] ?? 0.1)
        })
      })
      if (!isStraight) {
        break
      }
      end = next
    }
    start = end
  }
  const last = frames.at(-1)
  return last ? [...kept, last] : kept
}

interface KeyframeOptions {
  name: string
  /** What each frame sets, given the values for one moment between 0 and 1. */
  declare: (values: number[]) => string
  sample: (at: number) => number[]
  tolerance: number[]
}

export function keyframes({ name, declare, sample, tolerance }: KeyframeOptions): string {
  const count = 400
  const frames = Array.from({ length: count + 1 }, (_, index) => ({ at: index / count, values: sample(index / count) }))
  const rules = thin(frames, tolerance).map(({ at, values }) => `${round(at * 100)}%{${declare(values)}}`)
  return `@keyframes ${name}{${rules.join("")}}`
}

export interface SnapOptions {
  view: Projection
  /** Seconds for one full loop. */
  loop: number
  /** Seconds for one bob up and down. */
  beat: number
  bob: number
  lift: number
  /** How far to the side the piece waits before it moves over its place. */
  slide: readonly [number, number]
  /** How much the piece leans while it hovers, around `pivot`. */
  tilt: readonly [number, number]
  pivot: Point
  /** How tall the piece's sides are. */
  thickness: number
}

/** How far through its fall the piece is: 1 while it hovers, 0 once it's in place. */
function hoverAt(at: number): number {
  if (at < 0.46) {
    return 1
  }
  if (at < 0.52) {
    return 1 - ((at - 0.46) / 0.06) ** 3
  }
  if (at < 0.57) {
    const q = (at - 0.52) / 0.05
    return 0.06 * Math.sin(Math.PI * q) * (1 - q)
  }
  return smoothstep(0.8, 0.92, at)
}

const riseAt = ({ loop, beat, bob, lift }: SnapOptions, at: number) =>
  hoverAt(at) * (lift + bob * Math.sin((2 * Math.PI * at * loop) / beat))

/**
 * Cuts the sides that the neighbors will cover into layers, thin at the top, where the piece spends the most time. The
 * top layer fits in the gap around the piece, so it always shows.
 */
export function sideLayers(thickness: number): { depth: number; end: number }[] {
  const edges = [0, 0.08, 0.2, 0.36, 0.55, 0.77, 1].map((share) => share * thickness)
  return edges.slice(1).map((end, index) => ({ depth: edges[index] ?? 0, end }))
}

/** Hides a layer when it sinks below the tops of the neighbors, and shows it again when the piece lifts it out. */
function layerKeyframes(name: string, options: SnapOptions, depth: number, [above, below] = [1, 0]): string {
  const moments = Array.from({ length: options.loop * 1000 }, (_, index) => index / (options.loop * 1000))
  const isSunk = (at: number) => riseAt(options, at) < depth
  const [sinks = 1, rises = 1] = [moments.find(isSunk), moments.findLast(isSunk)]
  const percent = (at: number) => Math.round(at * 1e5) / 1e3
  return `@keyframes ${name}{0%{opacity:${above}}${percent(sinks)}%{opacity:${below}}${percent(rises)}%,100%{opacity:${above}}}`
}

const awayAt = (at: number) => 1 - smoothstep(0.38, 0.475, at) + smoothstep(0.87, 0.99, at)

/** Where a hovering piece is at one moment, as the last four numbers of a CSS matrix. */
function snapMatrix(options: SnapOptions, at: number): number[] {
  const { view, slide, tilt, pivot } = options
  const hover = hoverAt(at)
  const away = awayAt(at)
  const rise = riseAt(options, at)
  // The lean raises each point by how far it is from the pivot, so on screen it is a shear.
  const [a, b] = view.across
  const [c, d] = view.down
  const area = a * d - b * c
  const perX = (tilt[0] * d - tilt[1] * b) / area
  const perY = (tilt[1] * a - tilt[0] * c) / area
  const center = project(view, pivot)
  return [
    -hover * perX,
    1 - hover * perY,
    slide[0] * away,
    slide[1] * away - rise + hover * (perX * center.x + perY * center.y)
  ]
}

const precise = (value: number) => Math.round(value * 1e4) / 1e4

const toCss = ([shear = 0, stretch = 1, x = 0, y = 0]: number[]) =>
  `transform:matrix(1,${precise(shear)},0,${precise(stretch)},${round(x)},${round(y)})`

/** Keyframes for a piece that hovers, slides over its place and drops in, for its shadow and for its sides. */
export function snapKeyframes(name: string, options: SnapOptions): { css: string; resting: string } {
  const css = [
    keyframes({
      name,
      sample: (at) => snapMatrix(options, at),
      declare: toCss,
      tolerance: [0.0004, 0.0004, 0.15, 0.15]
    }),
    keyframes({
      name: `${name}-shadow`,
      sample: (at) => {
        const away = awayAt(at)
        return [options.slide[0] * away, options.slide[1] * away, smoothstep(0, 0.45, hoverAt(at))]
      },
      declare: ([x = 0, y = 0, opacity = 1]) =>
        `transform:translate(${round(x)}px,${round(y)}px);opacity:${round(opacity)}`,
      tolerance: [0.2, 0.2, 0.01]
    }),
    ...sideLayers(options.thickness).map(({ depth }, index) =>
      depth > 0 ? layerKeyframes(`${name}-side-${index}`, options, depth) : ""
    ),
    layerKeyframes(`${name}-sunken`, options, options.thickness, [0, 1])
  ]
  return { css: css.join(""), resting: toCss(snapMatrix(options, 0)) }
}

/** Keyframes for a mouse pointer that visits three places and comes back, resting at each. */
export function pointerKeyframes(name: string, stops: readonly (readonly [number, number])[]): string {
  const hops = [
    { start: 0.1, length: 0.11, bend: 0.1 },
    { start: 0.3, length: 0.08, bend: -0.14 },
    { start: 0.55, length: 0.13, bend: 0.09 },
    { start: 0.84, length: 0.12, bend: -0.08 }
  ]
  const places = [[0, 0], ...stops, [0, 0]] as const
  const sample = (at: number) => {
    let [x, y]: readonly [number, number] = places[0]
    for (const [index, hop] of hops.entries()) {
      const from = places[index]
      const to = places[index + 1]
      if (!from || !to || at < hop.start) {
        break
      }
      const p = clamp((at - hop.start) / hop.length)
      const share = 0.94 * handEase(p / 0.7) + 0.06 * handEase((p - 0.68) / 0.32)
      const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
      const curve = hop.bend * 4 * share * (1 - share)
      x = from[0] + dx * share - dy * curve
      y = from[1] + dy * share + dx * curve
    }
    return [x, y]
  }
  return keyframes({
    name,
    sample,
    declare: ([x = 0, y = 0]) => `transform:translate(${round(x)}px,${round(y)}px)`,
    tolerance: [0.25, 0.25]
  })
}

/** Keyframes that fade and grow something in for part of a loop. `show` and `hide` are seconds. */
export function popKeyframes(name: string, { loop, show, hide }: { loop: number; show: number; hide: number }): string {
  const percent = (seconds: number) => `${round((seconds / loop) * 100)}%`
  const hidden = "opacity:0;transform:scale(.5)"
  const shown = "opacity:1;transform:none"
  return `@keyframes ${name}{0%,${percent(show)}{${hidden}}${percent(show + 0.2)}{opacity:1;transform:scale(1.12)}${percent(show + 0.32)},${percent(hide)}{${shown}}${percent(hide + 0.2)},100%{${hidden}}}`
}

/** Seconds at which each typed letter appears, uneven enough to read as a person typing. */
export function typingTimes(count: number, start = 0.7): number[] {
  const pauses = [0.16, 0.13, 0.24, 0.15, 0.3, 0.14, 0.19]
  let time = start
  return Array.from({ length: count }, (_, index) => {
    const at = time
    time += pauses[index % pauses.length] ?? 0.16
    return at
  })
}
