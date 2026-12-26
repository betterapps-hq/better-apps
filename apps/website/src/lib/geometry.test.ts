import { describe, expect, it } from "vite-plus/test"
import { type Piece, pieceOutline, toPath, toPoints } from "./geometry.ts"

const size = { corner: 10, knob: 12, neck: 6, socket: 14, gap: 2 }
const furthestRight = (piece: Piece) => Math.max(...toPoints(pieceOutline(piece, size)).map(({ x }) => x))
const furthestLeft = (piece: Piece) => Math.min(...toPoints(pieceOutline(piece, size)).map(({ x }) => x))

describe("pieceOutline", () => {
  it("reaches past its edge with a tab and stays inside it with a socket", () => {
    const place = { x: 0, y: 0, width: 100, height: 100 }

    expect(furthestRight(place)).toBe(100)
    expect(furthestRight({ ...place, right: [{ kind: "tab", at: 50 }] })).toBeGreaterThan(118)
    expect(furthestLeft({ ...place, left: [{ kind: "socket", at: 50 }] })).toBe(0)
  })

  it("leaves room for the neighbor's tab in a socket", () => {
    const tab = pieceOutline({ x: 0, y: 0, width: 100, height: 100, right: [{ kind: "tab", at: 50 }] }, size)
    const socket = pieceOutline({ x: 102, y: 0, width: 100, height: 100, left: [{ kind: "socket", at: 50 }] }, size)
    const knob = tab.steps.find((step) => step.kind === "arc" && step.radius === size.knob)
    const hole = socket.steps.find((step) => step.kind === "arc" && step.radius === size.socket)

    const centers = [knob, hole].map((step) => (step?.kind === "arc" ? step.center : undefined))
    expect(centers[0]).toBeDefined()
    expect(centers[1]?.x).toBeCloseTo(centers[0]?.x ?? 0)
    expect(centers[1]?.y).toBeCloseTo(centers[0]?.y ?? 0)
  })

  it("draws a closed path", () => {
    expect(toPath(pieceOutline({ x: 0, y: 0, width: 40, height: 40 }, size))).toMatch(/^M10 0L30 0A.+Z$/)
  })
})
