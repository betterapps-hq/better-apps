import type { FeatureSlug } from "../../data/features.ts"
import { type Connector, type Outline, type Piece, pieceOutline } from "../../lib/geometry.ts"

const tab = (at: number): Connector => ({ kind: "tab", at })
const socket = (at: number): Connector => ({ kind: "socket", at })

type Placed = Partial<Record<FeatureSlug, Piece>>

export interface PieceShape {
  feature: FeatureSlug
  outline: Outline
}

const outlines = (pieces: Placed, size: Parameters<typeof pieceOutline>[1]): PieceShape[] =>
  (Object.entries(pieces) as [FeatureSlug, Piece][]).map(([feature, piece]) => ({
    feature,
    outline: pieceOutline(piece, size)
  }))

/** The hero's pieces, one for each feature. Approvals fills the last gap. */
export const heroPieces = outlines(
  {
    anchors: { x: 0, y: 0, width: 200, height: 560, right: [tab(250), tab(450)] },
    mentions: { x: 206, y: 0, width: 194, height: 150, bottom: [tab(300)] },
    reactions: { x: 406, y: 0, width: 184, height: 150, bottom: [tab(500)] },
    attachments: { x: 596, y: 0, width: 204, height: 150, right: [tab(75)], bottom: [tab(668)] },
    comments: {
      x: 206,
      y: 156,
      width: 414,
      height: 184,
      top: [socket(300), socket(500)],
      bottom: [socket(578)],
      left: [socket(250)]
    },
    domains: { x: 626, y: 156, width: 174, height: 184, top: [socket(668)], right: [tab(248)], bottom: [tab(733)] },
    collaboration: { x: 206, y: 346, width: 244, height: 214, left: [socket(450)] },
    "short-links": {
      x: 456,
      y: 346,
      width: 344,
      height: 214,
      top: [tab(578), socket(733)],
      right: [tab(450)],
      bottom: [tab(650)]
    },
    scheduling: { x: 0, y: 566, width: 400, height: 214, right: [tab(672)] },
    webhooks: { x: 806, y: 0, width: 94, height: 780, left: [socket(75), socket(248), socket(450), socket(670)] },
    approvals: { x: 406, y: 566, width: 394, height: 214, top: [socket(650)], right: [tab(670)], left: [socket(672)] }
  },
  { corner: 14, knob: 19, neck: 11, socket: 25, gap: 6 }
)

/** Fewer, larger pieces, readable on a phone. */
export const compactPieces = outlines(
  {
    comments: { x: 0, y: 0, width: 660, height: 168, bottom: [tab(606)] },
    collaboration: { x: 0, y: 174, width: 250, height: 210, right: [socket(300)], bottom: [socket(200)] },
    "short-links": {
      x: 256,
      y: 174,
      width: 404,
      height: 210,
      top: [socket(606)],
      bottom: [tab(606)],
      left: [tab(300)]
    },
    scheduling: { x: 0, y: 390, width: 327, height: 210, top: [tab(200)], right: [tab(495)] },
    approvals: { x: 333, y: 390, width: 327, height: 210, top: [socket(606)], left: [socket(495)] }
  },
  { corner: 18, knob: 27, neck: 16, socket: 33, gap: 6 }
)

/** Four pieces for the scene that closes each feature's page, with the feature in the middle. */
export function snapPieces([left, right, below, middle]: readonly [
  FeatureSlug,
  FeatureSlug,
  FeatureSlug,
  FeatureSlug
]) {
  return outlines(
    {
      [left]: { x: 30, y: 56, width: 140, height: 140, right: [socket(126)] },
      [right]: { x: 320, y: 56, width: 140, height: 140, left: [socket(126)] },
      [below]: { x: 175, y: 201, width: 140, height: 140, top: [socket(245)] },
      [middle]: { x: 175, y: 56, width: 140, height: 140, right: [tab(126)], bottom: [tab(245)], left: [tab(126)] }
    },
    { corner: 16, knob: 20, neck: 12, socket: 25, gap: 5 }
  )
}

/** The layer of features in the stack drawing. */
export const stackPieces = (() => {
  const rows: FeatureSlug[][] = [
    ["short-links", "mentions", "reactions", "attachments"],
    ["collaboration", "approvals", "anchors", "domains"],
    ["comments", "scheduling", "webhooks"]
  ]
  const placed: Placed = {}
  for (const [index, row] of rows.entries()) {
    let x = 2
    const y = 2 + index * 100
    for (const [place, feature] of row.entries()) {
      const width = feature === "comments" ? 206 : 101
      placed[feature] = {
        x,
        y,
        width,
        height: 96,
        left: place > 0 ? [socket(y + 48)] : [],
        right: place < row.length - 1 ? [tab(y + 48)] : []
      }
      x += width + 4
    }
  }
  return outlines(placed, { corner: 9, knob: 13, neck: 8, socket: 17, gap: 4 })
})()

/** Pieces joined in a line, each `side` pixels square. */
export function rowPieces(features: readonly FeatureSlug[], side: number): PieceShape[] {
  const gap = side * 0.035
  const placed: Placed = {}
  for (const [index, feature] of features.entries()) {
    placed[feature] = {
      x: index * (side + gap),
      y: 0,
      width: side,
      height: side,
      left: index > 0 ? [socket(side / 2)] : [],
      right: index < features.length - 1 ? [tab(side / 2)] : []
    }
  }
  return outlines(placed, { corner: side * 0.13, knob: side * 0.15, neck: side * 0.09, socket: side * 0.185, gap })
}

export function find(shapes: PieceShape[], feature: FeatureSlug): PieceShape {
  const shape = shapes.find((candidate) => candidate.feature === feature)
  if (!shape) {
    throw new Error(`There is no ${feature} piece here`)
  }
  return shape
}
