// Where carets and selected words are drawn, in pixels from the page's top left corner.
import type { EditorView } from "@tiptap/pm/view"
import type { CaretRange } from "./sharedCaret"

export interface Spot {
  x: number
  y: number
  /** As tall as the line it's on. */
  height: number
  /** Whether nothing follows it on its line. */
  isAtEnd: boolean
  /** How far it is from the right edge of what the page is in. */
  room: number
}

export interface Line {
  x: number
  y: number
  width: number
  height: number
  isInCode: boolean
}

function lineHeightAt(view: EditorView, position: number): number {
  const { node } = view.domAtPos(position)
  const element = node instanceof Element ? node : node.parentElement
  return element ? Number.parseFloat(getComputedStyle(element).lineHeight) : 0
}

/** The right edge of what cuts the page off, such as a card on the home screen, or else of the window. */
const rightEdgeOf = ({ dom }: EditorView) =>
  (dom.closest("[data-clips]") ?? document.documentElement).getBoundingClientRect().right

export function spotOf(view: EditorView, position: number): Spot {
  const page = view.dom.getBoundingClientRect()
  const { parent, parentOffset } = view.state.doc.resolve(position)
  const isAtEnd = parentOffset === parent.content.size
  const { left, top, bottom } = view.coordsAtPos(position, isAtEnd ? -1 : 1)
  const height = lineHeightAt(view, position)
  return {
    x: left - page.left,
    y: (top + bottom - height) / 2 - page.top,
    height,
    isAtEnd,
    room: rightEdgeOf(view) - left
  }
}

/** One box for each line of a range that stays inside one block. */
function linesIn(view: EditorView, from: number, to: number, isInCode: boolean): Line[] {
  const page = view.dom.getBoundingClientRect()
  const height = lineHeightAt(view, from)
  const [start, end] = [view.domAtPos(from), view.domAtPos(to)]
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const lines: Line[] = []
  for (const { left, top, bottom, width } of range.getClientRects()) {
    const x = left - page.left
    const y = (top + bottom - height) / 2 - page.top
    const line = lines.find((each) => Math.abs(each.y - y) < height / 2)
    if (!line) {
      lines.push({ x, y, width, height, isInCode })
      continue
    }
    // Bold or linked words have a box of their own on the same line.
    const right = Math.max(line.x + line.width, x + width)
    line.x = Math.min(line.x, x)
    line.width = right - line.x
  }
  return lines
}

export function selectedLines(view: EditorView, { anchor, head }: CaretRange): Line[] {
  const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)]
  const lines: Line[] = []
  if (from === to) {
    return lines
  }
  view.state.doc.nodesBetween(from, to, (node, start) => {
    if (!node.isTextblock) {
      return true
    }
    const [first, last] = [Math.max(from, start + 1), Math.min(to, start + 1 + node.content.size)]
    if (first < last) {
      lines.push(...linesIn(view, first, last, node.type.name === "codeBlock"))
    }
    return false
  })
  return lines
}
