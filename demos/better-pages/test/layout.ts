// Where a page's words are, which happy-dom doesn't work out. Every letter is as wide as the next one, and a block
// takes as many lines as its letters need, one block under the other.
import { vi } from "vite-plus/test"

/** Pixels. */
export const letter = { width: 10, height: 30 }
/** How many letters fit on a line. */
export const perLine = 60
/** Where the page's first letter is in the window. */
export const corner = { left: 100, top: 120 }

const isBlock = (element: Element) => /^(?:H1|H2|P|PRE|HR)$/.test(element.tagName)

const linesOf = (block: Element) => Math.max(1, Math.ceil(block.textContent.length / perLine))

/** The line a block starts on. */
function lineOf(block: Element, page: Element): number {
  let line = 0
  for (const each of page.querySelectorAll("*")) {
    if (each === block) {
      return line
    }
    if (isBlock(each)) {
      line += linesOf(each)
    }
  }
  return line
}

/** How far down each page's frame is scrolled, such as a card's that follows whoever writes. */
const topOf = (page: Element) => {
  const frame = page.closest<HTMLElement>("[data-clips]")
  return frame ? 0 : corner.top - window.scrollY
}

interface Place {
  page: Element
  block: Element
  /** How many of the block's letters come before. */
  letters: number
}

function placeOf(node: Node, offset: number): Place | null {
  const element = node instanceof Element ? node : node.parentElement
  const page = element?.closest(".page-text")
  let block = element
  while (block && block !== page && !isBlock(block)) {
    block = block.parentElement
  }
  if (!page || !block || block === page) {
    return null
  }
  const before = document.createRange()
  before.setStart(block, 0)
  before.setEnd(node, offset)
  return { page, block, letters: before.toString().length }
}

/** One box for each line that these letters of a block are on. */
function boxesOf({ page, block, letters: from }: Place, to: number): DOMRect[] {
  const left = page.closest("[data-clips]") ? 0 : corner.left
  const boxes: DOMRect[] = []
  const start = lineOf(block, page)
  let at = from
  do {
    // The end of a full line is the end of that line, and not the start of the next one.
    const line = Math.floor((at === to && at > 0 ? at - 1 : at) / perLine)
    const end = Math.min(to, (line + 1) * perLine)
    boxes.push(
      new DOMRect(
        left + (at - line * perLine) * letter.width,
        topOf(page) + (start + line) * letter.height,
        (end - at) * letter.width,
        letter.height
      )
    )
    at = end
  } while (at < to)
  return boxes
}

/** The boxes of letters that aren't all the same kind: bold or linked ones have boxes of their own. */
function boxesBetween(start: Place, to: number): DOMRect[] {
  const texts = document.createTreeWalker(start.block, NodeFilter.SHOW_TEXT)
  const boxes: DOMRect[] = []
  let at = 0
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const [from, end] = [Math.max(at, start.letters), Math.min(at + (text.textContent?.length ?? 0), to)]
    if (from < end) {
      boxes.push(...boxesOf({ ...start, letters: from }, end))
    }
    at += text.textContent?.length ?? 0
  }
  return boxes.length > 0 ? boxes : boxesOf(start, to)
}

const heightOf = (page: Element) =>
  [...page.querySelectorAll("*")].filter(isBlock).reduce((sum, each) => sum + linesOf(each), 0) * letter.height

function boxesOfElement(element: Element): DOMRect[] {
  if (element === document.documentElement) {
    return [new DOMRect(0, 0, window.innerWidth, window.innerHeight)]
  }
  if (element.classList.contains("page-text")) {
    const left = element.closest("[data-clips]") ? 0 : corner.left
    return [new DOMRect(left, topOf(element), perLine * letter.width, heightOf(element))]
  }
  const inside = element.closest("[data-clips]") ? null : element.querySelector(".page-text")
  if (inside) {
    // What's around the page goes from the top of the window to where the page ends.
    const height = Math.max(window.innerHeight, corner.top + heightOf(inside))
    return [new DOMRect(0, -window.scrollY, window.innerWidth, height)]
  }
  const place = placeOf(element, 0)
  if (!place) {
    return [new DOMRect()]
  }
  if (place.block === element) {
    const [first] = boxesOf({ ...place, letters: 0 }, 0)
    return [new DOMRect(first?.x, first?.y, perLine * letter.width, linesOf(element) * letter.height)]
  }
  return boxesOf(place, place.letters + element.textContent.length)
}

const nothing = () => new DOMRect()

type Measure<Measured> = (this: Measured) => unknown

function replace<Measured extends object>(prototype: Measured, methods: Record<string, Measure<Measured>>): void {
  for (const [name, value] of Object.entries(methods)) {
    Object.defineProperty(prototype, name, { value, configurable: true })
  }
}

const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })

/** Covers this much of the bottom of the window with a phone's keyboard. */
export function raiseKeyboard(height: number): void {
  viewport.height = window.innerHeight - height
  viewport.dispatchEvent(new Event("resize"))
}

/** Lets the app measure where words are, and scroll to them. */
export function installLayout(): void {
  replace(Range.prototype, {
    getClientRects() {
      const start = placeOf(this.startContainer, this.startOffset)
      const end = placeOf(this.endContainer, this.endOffset)
      return start && end && start.block === end.block ? boxesBetween(start, end.letters) : []
    },
    getBoundingClientRect() {
      return this.getClientRects()[0] ?? nothing()
    }
  })
  replace(Element.prototype, {
    getClientRects() {
      return boxesOfElement(this)
    },
    getBoundingClientRect() {
      return boxesOfElement(this)[0] ?? nothing()
    }
  })
  const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop") as Required<PropertyDescriptor>
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get,
    // Everything fits in its frame, so only the window scrolls.
    set(this: Element, top: number) {
      if (this === document.documentElement) {
        set.call(this, top)
      }
    }
  })
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.getBoundingClientRect().height
    }
  })
  vi.stubGlobal("visualViewport", viewport)
  const styles = window.getComputedStyle.bind(window)
  vi.stubGlobal("getComputedStyle", (element: Element) => {
    const style = styles(element)
    return element.closest(".page-text")
      ? new Proxy(style, {
          get(target, name) {
            const value: unknown = name === "lineHeight" ? `${letter.height}px` : Reflect.get(target, name, target)
            return typeof value === "function" ? (value.bind(target) as unknown) : value
          }
        })
      : style
  })
}
