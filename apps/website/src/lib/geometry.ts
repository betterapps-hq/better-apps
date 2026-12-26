/** Shapes for the puzzle pieces and plates, drawn clockwise on a flat surface. */

export interface Point {
  x: number
  y: number
}

interface Line {
  kind: "line"
  to: Point
}

interface Arc {
  kind: "arc"
  center: Point
  radius: number
  /** Angle the arc starts at, in radians. */
  from: number
  /** How far it turns. Positive is clockwise on screen. */
  turn: number
  to: Point
}

export interface Outline {
  start: Point
  steps: (Line | Arc)[]
}

/** A knob that sticks out of an edge, or the hole a neighbor's knob fits in. `at` is its center along the edge. */
export interface Connector {
  kind: "tab" | "socket"
  at: number
}

interface PieceSize {
  corner: number
  knob: number
  /** Half the width of the knob's neck. */
  neck: number
  socket: number
  /** The space between two pieces that are joined. */
  gap: number
}

export interface Piece {
  x: number
  y: number
  width: number
  height: number
  top?: Connector[]
  right?: Connector[]
  bottom?: Connector[]
  left?: Connector[]
}

const quarter = Math.PI / 2

/** Draws a rounded rectangle with a connector wherever the piece has one. */
export function pieceOutline(piece: Piece, size: PieceSize): Outline {
  const { corner } = size
  const left = piece.x
  const top = piece.y
  const right = piece.x + piece.width
  const bottom = piece.y + piece.height
  const steps: Outline["steps"] = []

  const line = (x: number, y: number) => steps.push({ kind: "line", to: { x, y } })
  const turn = (center: Point, from: number, to: Point) =>
    steps.push({ kind: "arc", center, radius: corner, from, turn: quarter, to })

  /** Adds the connectors along one edge. `along` is the way the outline travels and `out` points away from the piece. */
  const edge = (connectors: Connector[] | undefined, pointAt: (at: number) => Point, along: Point, out: Point) => {
    const forward = along.x + along.y > 0
    const ordered = (connectors ?? []).toSorted((a, b) => (forward ? a.at - b.at : b.at - a.at))
    const reach = Math.sqrt(size.knob ** 2 - size.neck ** 2)

    for (const connector of ordered) {
      const middle = pointAt(connector.at)
      const isTab = connector.kind === "tab"
      const radius = isTab ? size.knob : size.socket
      const offset = isTab ? reach : size.gap - reach
      const half = Math.sqrt(radius ** 2 - offset ** 2)
      const center = { x: middle.x + out.x * offset, y: middle.y + out.y * offset }
      const enter = { x: middle.x - along.x * half, y: middle.y - along.y * half }
      const exit = { x: middle.x + along.x * half, y: middle.y + along.y * half }
      const sweep = 2 * Math.PI - 2 * Math.asin(half / radius)
      line(enter.x, enter.y)
      steps.push({
        kind: "arc",
        center,
        radius,
        from: Math.atan2(enter.y - center.y, enter.x - center.x),
        turn: isTab ? sweep : -sweep,
        to: exit
      })
    }
  }

  edge(piece.top, (at) => ({ x: at, y: top }), { x: 1, y: 0 }, { x: 0, y: -1 })
  line(right - corner, top)
  turn({ x: right - corner, y: top + corner }, -quarter, { x: right, y: top + corner })
  edge(piece.right, (at) => ({ x: right, y: at }), { x: 0, y: 1 }, { x: 1, y: 0 })
  line(right, bottom - corner)
  turn({ x: right - corner, y: bottom - corner }, 0, { x: right - corner, y: bottom })
  edge(piece.bottom, (at) => ({ x: at, y: bottom }), { x: -1, y: 0 }, { x: 0, y: 1 })
  line(left + corner, bottom)
  turn({ x: left + corner, y: bottom - corner }, quarter, { x: left, y: bottom - corner })
  edge(piece.left, (at) => ({ x: left, y: at }), { x: 0, y: -1 }, { x: -1, y: 0 })
  line(left, top + corner)
  turn({ x: left + corner, y: top + corner }, 2 * quarter, { x: left + corner, y: top })

  return { start: { x: left + corner, y: top }, steps }
}

export function rectOutline(x: number, y: number, width: number, height: number, corner: number): Outline {
  return pieceOutline({ x, y, width, height }, { corner, knob: 0, neck: 0, socket: 0, gap: 0 })
}

export const round = (value: number) => Math.round(value * 100) / 100

/** The outline as SVG path data. */
export function toPath({ start, steps }: Outline): string {
  const parts = [`M${round(start.x)} ${round(start.y)}`]
  for (const step of steps) {
    const to = `${round(step.to.x)} ${round(step.to.y)}`
    if (step.kind === "line") {
      parts.push(`L${to}`)
    } else {
      const large = Math.abs(step.turn) > Math.PI ? 1 : 0
      parts.push(`A${round(step.radius)} ${round(step.radius)} 0 ${large} ${step.turn > 0 ? 1 : 0} ${to}`)
    }
  }
  return `${parts.join("")}Z`
}

/** The outline as points close enough together that its curves look smooth. */
export function toPoints({ start, steps }: Outline): Point[] {
  const points = [start]
  for (const step of steps) {
    if (step.kind === "arc") {
      const count = Math.max(2, Math.ceil(Math.abs(step.turn) / (Math.PI / 16)))
      for (let i = 1; i < count; i++) {
        const angle = step.from + (step.turn * i) / count
        points.push({
          x: step.center.x + step.radius * Math.cos(angle),
          y: step.center.y + step.radius * Math.sin(angle)
        })
      }
    }
    points.push(step.to)
  }
  return points
}
