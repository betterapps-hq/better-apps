import { describe, expect, it } from "vite-plus/test"
import { type SnapOptions, pointerKeyframes, popKeyframes, snapKeyframes, typingTimes } from "./motion.ts"

/** The frames of one animation, from each percentage to what it sets. */
function framesOf(css: string): Map<number, string> {
  return new Map([...css.matchAll(/([\d.]+)%\{([^}]*)\}/g)].map(([, at, rule]) => [Number(at), rule ?? ""]))
}

/** Where the pointer is at one moment, rounded to whole pixels, moving in a straight line between frames. */
function placeAt(css: string, at: number): number[] {
  const frames = [...framesOf(css)].map(([percent, rule]) => ({
    at: percent / 100,
    place: [...rule.matchAll(/(-?[\d.]+)px/g)].map(([, value]) => Number(value))
  }))
  const next = frames.findIndex((frame) => frame.at >= at)
  const [from, to] = [frames[Math.max(next - 1, 0)], frames[next]]
  if (!from || !to) {
    return []
  }
  const share = to.at === from.at ? 0 : (at - from.at) / (to.at - from.at)
  return from.place.map((value, index) => Math.round(value + ((to.place[index] ?? 0) - value) * share))
}

describe("pointerKeyframes", () => {
  it("ends where it started, so the loop doesn't jump", () => {
    const frames = framesOf(
      pointerKeyframes("sam", [
        [40, 0],
        [80, 30],
        [10, 60]
      ])
    )

    expect(frames.get(0)).toBe("transform:translate(0px,0px)")
    expect(frames.get(100)).toBe(frames.get(0))
  })

  it("rests at each stop", () => {
    const css = pointerKeyframes("sam", [
      [40, 0],
      [80, 30],
      [10, 60]
    ])

    // Halfway through the wait before each hop.
    expect(placeAt(css, 0.25)).toEqual([40, 0])
    expect(placeAt(css, 0.47)).toEqual([80, 30])
    expect(placeAt(css, 0.76)).toEqual([10, 60])
  })
})

const options: SnapOptions = {
  view: { origin: [0, 0], across: [0.95, 0.24], down: [-0.4, 0.8], flat: [0, 0] },
  loop: 9,
  beat: 3,
  bob: 6,
  lift: 60,
  slide: [30, 10],
  tilt: [0.05, -0.03],
  pivot: { x: 50, y: 50 }
}

describe("snapKeyframes", () => {
  const { css, resting } = snapKeyframes("piece", options)
  const [slide = "", lift = "", shadow = ""] = css.split(/(?=@keyframes)/)

  it("lays the piece exactly in its place, with no lift, lean or shadow", () => {
    expect([...framesOf(slide).values()]).toContain("transform:translate(0px,0px)")
    expect([...framesOf(lift).values()]).toContain("transform:matrix(1,0,0,1,0,0)")
    expect([...framesOf(shadow).values()]).toContain("opacity:0")
  })

  it("starts from where the piece rests when motion is off, and ends there", () => {
    for (const [frames, rest] of [
      [framesOf(slide), resting.slide],
      [framesOf(lift), resting.lift]
    ] as const) {
      expect(frames.get(0)).toBe(rest)
      expect(frames.get(100)).toBe(rest)
    }
  })
})

describe("popKeyframes", () => {
  it("shows the element only between its two times", () => {
    const css = popKeyframes("reply", { loop: 10, show: 2, hide: 6 })

    expect(css).toContain("0%,20%{opacity:0")
    expect(css).toContain("60%{opacity:1")
    expect(css).toContain("62%,100%{opacity:0")
  })
})

describe("typingTimes", () => {
  it("types one letter after another at uneven speed", () => {
    const times = typingTimes(5)
    const pauses = times.slice(1).map((time, index) => time - (times[index] ?? 0))

    expect(times).toHaveLength(5)
    expect(Math.min(...pauses)).toBeGreaterThan(0)
    expect(new Set(pauses.map((pause) => pause.toFixed(2))).size).toBeGreaterThan(1)
  })
})
