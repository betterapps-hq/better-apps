// Where carets and selected words are drawn, in pixels from the letter's top left corner.
import type { EditorView } from "@tiptap/pm/view"
import type { CaretRange } from "./shared-caret"

export interface Spot {
  x: number
  y: number
  /** As tall as the line it's on. */
  height: number
  /** Whether nothing follows it on its line. */
  isAtEnd: boolean
  /** How far it is from the right edge of the window. */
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

export function spotOf(view: EditorView, position: number): Spot {
  const letter = view.dom.getBoundingClientRect()
  const { parent, parentOffset } = view.state.doc.resolve(position)
  const isAtEnd = parentOffset === parent.content.size
  const { left, top, bottom } = view.coordsAtPos(position, isAtEnd ? -1 : 1)
  const height = lineHeightAt(view, position)
  const { clientWidth } = document.documentElement
  return {
    x: left - letter.left,
    y: (top + bottom - height) / 2 - letter.top,
    height,
    isAtEnd,
    room: clientWidth - left
  }
}

/** One box for each line of a range that stays inside one block. */
function linesIn(view: EditorView, from: number, to: number, isInCode: boolean): Line[] {
  const letter = view.dom.getBoundingClientRect()
  const height = lineHeightAt(view, from)
  const [start, end] = [view.domAtPos(from), view.domAtPos(to)]
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const lines: Line[] = []
  for (const { left, top, bottom, width } of range.getClientRects()) {
    const x = left - letter.left
    const y = (top + bottom - height) / 2 - letter.top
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
