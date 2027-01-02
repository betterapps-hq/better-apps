import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { createGlide, type GlidePoint } from "./glide.js"

const frameMs = 1000 / 60
let now = 0
let frames = new Map<number, (now: number) => void>()
let wantsLessMotion = false
let isHidden = false

beforeEach(() => {
  now = 0
  frames = new Map()
  wantsLessMotion = false
  isHidden = false
  let count = 0
  vi.spyOn(performance, "now").mockImplementation(() => now)
  vi.stubGlobal("document", {
    get hidden() {
      return isHidden
    }
  })
  vi.stubGlobal("matchMedia", () => ({ matches: wantsLessMotion }))
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
  vi.stubGlobal("requestAnimationFrame", (draw: (now: number) => void) => {
    count += 1
    frames.set(count, draw)
    return count
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A cursor on screen. `play` lets time pass, delivering each position when it arrives. */
function cursor() {
  const drawn: (GlidePoint & { at: number })[] = []
  const glide = createGlide((point) => drawn.push({ ...point, at: now }))
  const waiting: { arrives: number; at: number; x: number; since?: number }[] = []
  const play = (until: number, arrivals: { arrives: number; at: number; x: number; since?: number }[] = []) => {
    waiting.push(...arrivals)
    while (now + frameMs <= until) {
      const next = now + frameMs
      while (waiting[0] && waiting[0].arrives <= next) {
        const { arrives, at, x, since = 0 } = waiting.shift() as (typeof waiting)[number]
        now = arrives
        glide.to({ x, y: 0, at, since })
      }
      now = next
      const due = [...frames.values()]
      frames.clear()
      for (const draw of due) {
        draw(now)
      }
    }
  }
  /** The pixels it moved in each frame since a time. */
  const steps = (since: number) => {
    const seen = drawn.filter(({ at }) => at >= since)
    return seen.slice(1).map(({ x }, index) => x - (seen[index] as GlidePoint).x)
  }
  return { glide, drawn, play, steps, x: () => drawn.at(-1)?.x }
}

/** A mouse that moves one pixel a millisecond, with a position every so often. They arrive in the order they were sent. */
function moving(until: number, every: number, delay: (at: number) => number) {
  let arrives = 0
  return Array.from({ length: Math.floor(until / every) + 1 }, (_, index) => {
    const at = index * every
    arrives = Math.max(arrives, at + delay(at))
    return { at, arrives, x: at }
  })
}

describe("a cursor that glides", () => {
  it("draws steady samples immediately, buffers jitter, then removes the extra delay", () => {
    const { glide, x, play } = cursor()
    glide.to({ x: 0, y: 0, at: 0, since: 0 })
    now = 60
    glide.to({ x: 60, y: 0, at: 60, since: 0 })
    expect(x()).toBe(60)
    now = 164
    glide.to({ x: 120, y: 0, at: 120, since: 0 })
    expect(x()).toBeLessThan(120)
    play(
      3000,
      moving(2700, 60, () => 44).map(({ x, at, arrives }) => ({ x: x + 180, at: at + 180, arrives: arrives + 180 }))
    )
    expect(x()).toBe(2880)
    expect(frames.size).toBe(0)
  })

  it("keeps a steady pointer within two frames of its owner and settles promptly", () => {
    const { play, x } = cursor()
    play(
      1000,
      moving(1000, 20, () => 0)
    )
    expect(now - (x() ?? 0)).toBeLessThan(2 * frameMs)
    play(1080)
    expect(x()).toBe(1000)
    expect(frames.size).toBe(0)
  })

  it("moves as evenly as the mouse did, however unevenly its positions arrive", () => {
    const { play, steps, x } = cursor()
    play(
      3000,
      moving(3000, 20, (at) => 10 + ((at * 7) % 40))
    )
    for (const step of steps(1000)) {
      expect(step).toBeGreaterThan(frameMs * 0.7)
      expect(step).toBeLessThan(frameMs * 1.3)
    }
    expect(x()).toBeGreaterThan(2850)
    play(4000)
    expect(x()).toBe(3000)
    expect(frames.size).toBe(0)
  })

  it("keeps moving through a stall as long as one before it", () => {
    const { play, steps, x } = cursor()
    // Every second, nothing arrives for a fifth of it, and then only the last position from that time.
    const stalled = moving(4000, 20, () => 10).filter(({ at }) => at % 1000 < 800)
    play(950, stalled)
    // The steady path holds the last sample without scheduling any more frames.
    expect(x()).toBe(780)
    play(4000)
    const later = steps(1900).slice(0, 100)
    expect(Math.min(...later)).toBeGreaterThan(frameMs * 0.6)
    expect(Math.max(...later)).toBeLessThan(frameMs * 1.4)
  })

  it("never goes past the last position, or back", () => {
    const { play, steps, drawn } = cursor()
    play(
      2000,
      moving(500, 50, () => 10)
    )
    expect(Math.min(...steps(0))).toBeGreaterThanOrEqual(0)
    expect(Math.max(...drawn.map(({ x }) => x))).toBe(500)
  })

  it.each([
    { every: 17, speed: 3, until: 200, creeps: [290, 380] },
    { every: 50, speed: 3, until: 200, creeps: [290, 380] },
    { every: 50, speed: 3.2, until: 250, creeps: [330, 410, 490, 570] },
    { every: 200, speed: 3.2, until: 200, creeps: [400, 600, 800] },
    { every: 50, speed: 1, until: 500, creeps: [590] }
  ])(
    "stops where the mouse did after $speed px/ms, with a position every $every ms",
    ({ every, speed, until, creeps }) => {
      const { play, steps, drawn } = cursor()
      const fast = moving(until, every, () => 10).map((position) => ({ ...position, x: position.x * speed }))
      const end = fast.at(-1)?.x ?? 0
      // A hand never stops dead: it creeps on by a pixel at a time, too soon to count as a rest.
      const creep = creeps.map((at, index) => ({ at, arrives: at + 10, x: end + index + 1 }))
      play(3000, [...fast, ...creep])
      expect(Math.max(...drawn.map(({ x }) => x))).toBeCloseTo(end + creeps.length)
      expect(Math.min(...steps(0))).toBeGreaterThan(-0.001)
    }
  )

  it("starts at once after a rest, without creeping through it", () => {
    const { play, x } = cursor()
    play(
      5000,
      moving(200, 20, () => 10)
    )
    expect(x()).toBe(200)
    const again = [0, 20, 40, 60, 80, 100].map((ms) => ({
      at: 5000 + ms,
      arrives: 5010 + ms,
      x: 200 + ms,
      since: 5000
    }))
    play(5300, again)
    expect(x()).toBe(300)
  })

  it("jumps with the page when it scrolls", () => {
    const { glide, play, drawn, x } = cursor()
    glide.to({ x: 10, y: 10, at: 1, since: 0 })
    glide.to({ x: 10, y: 60, at: 1, since: 0 })
    expect(drawn).toMatchObject([{ y: 10 }, { x: 10, y: 60 }])
    glide.to({ x: 110, y: 60, at: 101, since: 0 })
    glide.to({ x: 610, y: 60, at: 101, since: 0 })
    expect(x()).toBeGreaterThan(500)
    play(1000)
    expect(x()).toBe(610)
  })

  it("goes on from where it is when its person moves to another tab, which has its own clock", () => {
    const { play, x, steps } = cursor()
    play(1000, [{ at: 90_000, arrives: 10, x: 0, since: 90_000 }])
    play(1500, [{ at: 40, arrives: 1010, x: 100, since: 40 }])
    expect(x()).toBe(100)
    expect(Math.max(...steps(1000))).toBeLessThan(100)
    play(9000, [{ at: 60, arrives: 8000, x: 200, since: 60 }])
    expect(x()).toBe(200)
  })

  it("moves evenly again after a rest during which the other page's clock fell behind", () => {
    const { play, steps, x } = cursor()
    play(
      1000,
      moving(1000, 20, () => 10)
    )
    const lost = 1500
    const start = 60_000
    play(
      start + 1000,
      moving(1000, 20, () => 10).map(({ at, arrives, x: moved }) => ({
        at: start - lost + at,
        arrives: start + arrives,
        x: 1000 + moved,
        since: start - lost
      }))
    )
    for (const step of steps(start + 300)) {
      expect(step).toBeGreaterThan(frameMs * 0.7)
      expect(step).toBeLessThan(frameMs * 1.3)
    }
    expect(x()).toBeGreaterThan(1850)
  })

  it("keeps no movement for a hidden page, and is up to date when it's shown", () => {
    const { glide, drawn, play, x } = cursor()
    glide.to({ x: 0, y: 0, at: 0, since: 0 })
    glide.to({ x: 20, y: 0, at: 20, since: 0 })
    isHidden = true
    for (let at = 40; at <= 4000; at += 20) {
      glide.to({ x: at, y: 0, at, since: 0 })
    }
    expect(frames.size).toBe(0)
    expect(x()).toBe(4000)
    isHidden = false
    const before = drawn.length
    play(1000)
    expect(drawn).toHaveLength(before)
  })

  it("goes straight to each position for someone who asked for less motion", () => {
    wantsLessMotion = true
    const { glide, drawn } = cursor()
    glide.to({ x: 0, y: 0, at: 0, since: 0 })
    glide.to({ x: 300, y: 40, at: 20, since: 0 })
    expect(drawn).toMatchObject([{ x: 0 }, { x: 300, y: 40 }])
    expect(frames.size).toBe(0)
  })

  it("stops drawing once it's told to", () => {
    const { glide, play, drawn } = cursor()
    glide.to({ x: 0, y: 0, at: 0, since: 0 })
    glide.to({ x: 300, y: 40, at: 20, since: 0 })
    glide.stop()
    play(500)
    expect(drawn).toHaveLength(1)
  })
})
