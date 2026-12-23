// Finding words by where they are in an element's text. Positions leave out what people type and what's never a page's
// words, such as a script. They count words that CSS hides, since a phone and a desktop can hide different ones.

/** One line of highlighted words, in CSS pixels from the root's top left corner. */
export interface TextRect {
  x: number
  y: number
  width: number
  height: number
}

/** The words from one text node. */
interface TextPart {
  node: Text
  from: number
  to: number
  text: string
  /** How many line breaks come before it. */
  breaks: number
}

interface Line {
  left: number
  top: number
  width: number
  height: number
}

/** Elements whose text isn't the page's words. */
const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "INPUT", "SELECT", "OPTION"])

/** Whether an element makes what's in it something people type in. */
function isEditor(element: Element): boolean {
  const editable = element.getAttribute("contenteditable")
  return editable !== null && editable.toLowerCase() !== "false"
}

/** Whether an element is something people type in, or inside one. */
function isTypedIn(element: Element): boolean {
  const editable = element.closest("[contenteditable]")
  return Boolean(element.closest("input, textarea, select")) || (editable !== null && isEditor(editable))
}

/** Every text node under an element that holds the page's words, in order, with how many line breaks come before it. */
function* textNodes(element: Element): Generator<{ node: Text; breaks: number }> {
  const view = element.ownerDocument.defaultView
  if (!view) {
    return
  }
  const { NodeFilter } = view
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT + NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.nodeType !== 1) {
        return NodeFilter.FILTER_ACCEPT
      }
      const { tagName } = node as Element
      if (skipped.has(tagName) || isEditor(node as Element)) {
        return NodeFilter.FILTER_REJECT
      }
      return tagName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    }
  })
  let breaks = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 1) {
      breaks += 1
    } else {
      yield { node: node as Text, breaks }
    }
  }
}

// Two primes just under 2^26 and a base for each, so every product below stays a whole number JavaScript can hold.
const hashes = [
  { prime: 67_108_859, base: 31_415_927 },
  { prime: 67_108_837, base: 27_182_819 }
]

/** A 52-bit hash of a string, as 14 hexadecimal digits. It tells texts apart, and isn't meant to keep one secret. */
export function hashText(text: string): string {
  return hashes
    .map(({ prime, base }) => {
      let hash = text.length % prime
      for (let index = 0; index < text.length; index += 1) {
        hash = (hash * base + text.charCodeAt(index)) % prime
      }
      return hash.toString(16).padStart(7, "0")
    })
    .join("")
}

/** The parts of an element's text between two positions, or `null` when its text is too short or people type in it. */
export function textRange(element: Element, start: number, end: number): TextPart[] | null {
  if (start < 0 || end <= start || isTypedIn(element)) {
    return null
  }
  const parts: TextPart[] = []
  let position = 0
  for (const { node, breaks } of textNodes(element)) {
    const next = position + node.data.length
    if (next > start) {
      const from = Math.max(0, start - position)
      const to = Math.min(node.data.length, end - position)
      if (to > from) {
        parts.push({ node, from, to, text: node.data.slice(from, to), breaks })
      }
    }
    if (next >= end) {
      return parts
    }
    position = next
  }
  return null
}

/** Where a range's words are inside `root`: the closest element that holds them all, and their positions in it. */
export function readRange(
  range: Range,
  root: Element
): { element: Element; start: number; end: number; hash: string } | null {
  if (range.collapsed || isTypedIn(root) || !range.intersectsNode(root)) {
    return null
  }
  const parts: TextPart[] = []
  for (const { node, breaks } of textNodes(root)) {
    if (!range.intersectsNode(node)) {
      continue
    }
    const from = node === range.startContainer ? range.startOffset : 0
    const to = node === range.endContainer ? range.endOffset : node.data.length
    if (to > from) {
      parts.push({ node, from, to, text: node.data.slice(from, to), breaks })
    }
  }
  // Selecting a whole paragraph often runs on into the space before the next one, which belongs to neither.
  while (parts.length > 0 && parts[0]?.text.trim() === "") {
    parts.shift()
  }
  while (parts.length > 0 && parts.at(-1)?.text.trim() === "") {
    parts.pop()
  }
  const first = parts[0]
  const last = parts.at(-1)
  if (!first || !last) {
    return null
  }
  let element = first.node.parentElement
  while (element && element !== root && !element.contains(last.node)) {
    element = element.parentElement
  }
  if (!element) {
    return null
  }
  let position = 0
  for (const { node } of textNodes(element)) {
    if (node === first.node) {
      const start = position + first.from
      const text = parts.map((part) => part.text).join("")
      return { element, start, end: start + text.length, hash: hashText(text) }
    }
    position += node.data.length
  }
  return null
}

/** The nearest element that starts its own line, so words in two of them are never run together. */
function blockOf(node: Text): Element | null {
  let element = node.parentElement
  while (element) {
    const display = element.ownerDocument.defaultView?.getComputedStyle(element).display
    if (display !== "inline" && display !== "contents") {
      return element
    }
    element = element.parentElement
  }
  return null
}

/** The parts the page shows, without words that CSS hides. */
export function shownParts(parts: readonly TextPart[]): TextPart[] {
  return parts.filter(({ node }) => {
    let element = node.parentElement
    const view = node.ownerDocument.defaultView
    if (!element || !view || view.getComputedStyle(element).visibility === "hidden") {
      return false
    }
    for (; element; element = element.parentElement) {
      if (view.getComputedStyle(element).display === "none") {
        return false
      }
    }
    return true
  })
}

/** The words as someone would read them: one space for each line break or run of spaces, and between blocks. */
export function readableText(parts: readonly TextPart[]): string {
  let text = ""
  let block: Element | null = null
  let breaks = 0
  for (const part of parts) {
    const next = blockOf(part.node)
    const isApart = (block && next !== block) || part.breaks !== breaks
    text += (isApart ? " " : "") + part.text
    block = next
    breaks = part.breaks
  }
  return text.replace(/\s+/g, " ").trim()
}

/** The lines the words are on. Boxes that share a line become one, so a highlight has no seams between words. */
export function linesOf(parts: readonly TextPart[]): Line[] {
  const lines: Line[] = []
  for (const { node, from, to } of parts) {
    const range = node.ownerDocument.createRange()
    range.setStart(node, from)
    range.setEnd(node, to)
    for (const { left, top, width, height } of Array.from(range.getClientRects())) {
      if (width === 0 || height === 0) {
        continue
      }
      const line = lines.at(-1)
      const isSameLine =
        line &&
        Math.min(line.top + line.height, top + height) - Math.max(line.top, top) > Math.min(line.height, height) / 2
      // Words in two columns can sit at the same height, so a gap wider than the line is tall starts another box.
      if (!line || !isSameLine || left > line.left + line.width + line.height || left + width < line.left) {
        lines.push({ left, top, width, height })
        continue
      }
      const right = Math.max(line.left + line.width, left + width)
      const bottom = Math.max(line.top + line.height, top + height)
      line.left = Math.min(line.left, left)
      line.top = Math.min(line.top, top)
      line.width = right - line.left
      line.height = bottom - line.top
    }
  }
  return lines
}
