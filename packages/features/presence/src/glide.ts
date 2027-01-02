// Moves someone's cursor between the positions that arrive. Networks deliver them unevenly, so they're played back by when
// the mouse was there and not by when they came, a moment behind.

/** Where a cursor is drawn. */
export interface GlidePoint {
  x: number
  y: number
}

/** A position to glide to, as `useCursors` returns it. */
export interface GlideStop extends GlidePoint {
  /** When the mouse was there, in milliseconds on its own page's clock. */
  at: number
  /** When it started to move, on the same clock. */
  since: number
}

/** Moves one cursor. */
export interface Glide {
  /** Takes the next position. The same one again, at another point, means that the page moved, so the cursor jumps. */
  to(stop: GlideStop): void
  /** Stops drawing, for when the cursor goes. */
  stop(): void
}

interface Step extends GlidePoint {
  at: number
  /** Pixels per millisecond as it passes, once it's known. */
  speed: GlidePoint | null
  /** Whether the mouse rested from here to the next step. */
  isRest: boolean
}

/** Milliseconds it takes to slow down when the next position is late, and to pick up speed again. */
const easeMs = 10
/** Milliseconds over which it makes up for being too far behind, or too close. */
const correctMs = 100
/** The most milliseconds it plays behind to cover uneven arrivals. Past that, being up to date matters more. */
const mostBehindMs = 300
/** Milliseconds it stays that far behind, since uneven arrivals come in runs. */
const holdMs = 2000
/** Milliseconds it then takes to come most of the way closer. */
const settleMs = 1000
/** Milliseconds a mouse takes to its first position after a rest. */
const startMs = 16
/** Keep a frame in reserve for the next arrival when the sender and display run at different rates. */
const reserveMs = 17
/** Milliseconds late after which a page's clock must have changed, as when someone moves to another tab. */
const otherClockMs = 2000
/** Milliseconds without a position after which the two clocks are compared afresh, since they slowly drift apart. */
const compareAgainMs = 10_000

const still: GlidePoint = { x: 0, y: 0 }

/**
 * A step's speed for the stretch on one side of it. A mouse can stop much faster than its positions show, and at more than
 * three times the stretch's own speed, or against it, the curve would shoot past an end and come back.
 */
function held(speed: number, average: number): number {
  return speed * average > 0 ? Math.sign(speed) * Math.min(Math.abs(speed), 3 * Math.abs(average)) : 0
}

/** The point between two steps, on a curve that passes both at about their speeds and stays between them. */
function between(from: Step, to: Step, at: number): GlidePoint {
  const ms = to.at - from.at
  if (from.isRest || ms <= 0) {
    return at >= to.at ? to : from
  }
  const t = (at - from.at) / ms
  const along = (axis: keyof GlidePoint) => {
    const average = (to[axis] - from[axis]) / ms
    return (
      (1 + 2 * t) * (1 - t) ** 2 * from[axis] +
      t * (1 - t) ** 2 * ms * held((from.speed ?? still)[axis], average) +
      t ** 2 * (3 - 2 * t) * to[axis] +
      t ** 2 * (t - 1) * ms * held((to.speed ?? still)[axis], average)
    )
  }
  return { x: along("x"), y: along("y") }
}

function speedBetween(from: Step, to: Step): GlidePoint {
  const ms = to.at - from.at
  return from.isRest || ms <= 0 ? still : { x: (to.x - from.x) / ms, y: (to.y - from.y) / ms }
}

/** How fast it passes a step, from the steps around it. */
function speedAt(before: Step | undefined, step: Step, after: Step | undefined): GlidePoint {
  if (step.isRest || before?.isRest) {
    return still
  }
  const toStep = before && speedBetween(before, step)
  const fromStep = after && speedBetween(step, after)
  if (!toStep || !fromStep) {
    return toStep ?? fromStep ?? still
  }
  const share = (after.at - step.at) / (after.at - before.at)
  return { x: toStep.x * share + fromStep.x * (1 - share), y: toStep.y * share + fromStep.y * (1 - share) }
}

/**
 * Draws a cursor that moves smoothly between the positions `useCursors` returns. `draw` is called for each frame, so set
 * the element's `transform` there. Steady updates draw immediately. Uneven updates use a short playback buffer unless
 * the viewer asked for reduced motion.
 */
export function createGlide(draw: (point: GlidePoint) => void): Glide {
  let path: Step[] = []
  /** What this page's clock shows when a position arrives as fast as they do, less the other page's. */
  let ahead = 0
  let arrivedAt = 0
  let behindMs = 0
  let smoothUntil = 0
  let settlesAt = 0
  /** Where it is on the other page's clock, and how fast that passes: 1 is as fast as it happened. */
  let playhead = 0
  let pace = 0
  let frame = 0
  let drawnAt = 0

  const drawNow = () => {
    const [from, to] = path
    if (from) {
      draw(to ? between(from, to, playhead) : { x: from.x, y: from.y })
    }
  }

  /** Drops the steps it passed. The first two left are the ones it's between, whose speeds stay as they are. */
  const pass = () => {
    while (path[1] && path[1].at <= playhead) {
      path.shift()
    }
    const [from, to, after] = path
    if (from && to) {
      from.speed ??= speedAt(undefined, from, to)
      to.speed ??= speedAt(from, to, after)
    }
  }

  const step = (now: number) => {
    const ms = Math.min(100, Math.max(0, now - drawnAt))
    drawnAt = now
    const end = (path.at(-1) as Step).at
    const due = now - ahead - behindMs
    if (path[0]?.isRest && path[1]) {
      // Nothing moves while the mouse rests, so that part can be skipped.
      playhead = Math.max(playhead, Math.min(path[1].at, due))
      pace = 1
    }
    if (due - playhead > otherClockMs) {
      playhead = due
    }
    const wanted = Math.min(2, Math.max(0.5, 1 + (due - playhead) / correctMs))
    pace += (wanted - pace) * (1 - Math.exp(-ms / easeMs))
    // It slows down before it runs out, so a late position doesn't stop it dead.
    const left = end - playhead
    playhead += Math.min(pace * ms, left * (1 - Math.exp(-ms / easeMs)))
    pace = Math.min(pace, left / easeMs)
    if (end - playhead < 0.5) {
      playhead = end
    }
    pass()
    drawNow()
    frame = path.length > 1 ? requestAnimationFrame(step) : 0
  }

  const place = ({ x, y, at }: GlideStop) => {
    cancelAnimationFrame(frame)
    frame = 0
    path = [{ x, y, at, speed: null, isRest: false }]
    playhead = at
    pace = 0
    drawNow()
  }

  return {
    to(stop) {
      const now = performance.now()
      const { x, y, at, since } = stop
      const last = path.at(-1)
      // A hidden page draws nothing, so there's no movement to keep for it.
      if (!last || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        ahead = now - at
        arrivedAt = now
        smoothUntil = 0
        place(stop)
        return
      }
      if (at === last.at) {
        const [right, down] = [x - last.x, y - last.y]
        for (const step of path) {
          step.x += right
          step.y += down
        }
        drawNow()
        return
      }
      // Compare intervals rather than clocks. A steady stream needs no playback delay.
      // Keep the buffer through a burst of jitter, then return to the newest position.
      const interval = at - last.at
      if (interval < 0 || Math.abs(now - arrivedAt - interval) > 12 || (interval > 85 && since <= last.at)) {
        smoothUntil = now + holdMs
      }
      if (now >= smoothUntil) {
        ahead = now - at
        arrivedAt = now
        behindMs = 0
        place(stop)
        return
      }
      if (at < last.at || now - at - ahead > otherClockMs) {
        // Another clock, so it goes on from here as after a rest.
        const here = path[1] ? between(path[0] as Step, path[1], playhead) : last
        ahead = now - at
        place({ ...here, at: at - startMs * 2, since })
      }
      const from = path.at(-1) as Step
      ahead = now - arrivedAt > compareAgainMs ? now - at : Math.min(ahead, now - at)
      const starts = Math.min(at, since) - startMs
      const isRested = starts > from.at
      if (isRested) {
        from.isRest = true
        path.push({ x: from.x, y: from.y, at: starts, speed: still, isRest: false })
      }
      // How far behind it has to play to still be moving when this one came.
      const needed = Math.min(mostBehindMs, now - ahead - (isRested ? starts : from.at) + reserveMs)
      if (needed >= behindMs) {
        behindMs = needed
        settlesAt = now + holdMs
      } else if (now > settlesAt) {
        behindMs += (needed - behindMs) * (1 - Math.exp(-(now - arrivedAt) / settleMs))
      }
      arrivedAt = now
      path.push({ x, y, at, speed: null, isRest: false })
      pass()
      if (frame === 0) {
        drawnAt = now
        frame = requestAnimationFrame(step)
      }
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
      path = []
    }
  }
}
