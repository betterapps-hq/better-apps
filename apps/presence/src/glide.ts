interface Point {
  x: number
  y: number
}

/** How far behind the latest position an element trails, in milliseconds. Positions come 50 to 100 ms apart. */
const trailMs = 100

/**
 * Moves an element after a point that jumps, as a weight on a spring that never overshoots. Its speed changes gradually
 * too, so it neither stops between two positions nor turns sharply at one.
 */
export function createGlide(element: HTMLElement | SVGElement) {
  const pull = 2 / trailMs
  let target: Point = { x: 0, y: 0 }
  let at: Point | null = null
  let speed: Point = { x: 0, y: 0 }
  let frame = 0
  let drawnAt = 0

  const draw = ({ x, y }: Point) => {
    element.style.transform = `translate(${x}px, ${y}px)`
  }
  const along = (axis: keyof Point, from: Point, ms: number) => {
    const behind = from[axis] - target[axis]
    const push = (speed[axis] + pull * behind) * ms
    const fade = Math.exp(-pull * ms)
    speed[axis] = (speed[axis] - pull * push) * fade
    return target[axis] + (behind + push) * fade
  }
  const step = (now: number) => {
    if (!at) {
      return
    }
    const ms = Math.max(0, now - drawnAt)
    drawnAt = now
    at = { x: along("x", at, ms), y: along("y", at, ms) }
    const isThere = Math.hypot(at.x - target.x, at.y - target.y) < 0.1 && Math.hypot(speed.x, speed.y) < 0.001
    at = isThere ? target : at
    draw(at)
    frame = isThere ? 0 : requestAnimationFrame(step)
  }

  return {
    to(point: Point) {
      target = point
      if (!at || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        at = point
        draw(at)
      } else if (frame === 0) {
        drawnAt = performance.now()
        speed = { x: 0, y: 0 }
        frame = requestAnimationFrame(step)
      }
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }
}
