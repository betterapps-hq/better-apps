// Where an anchored record sits on the page in front of a viewer. Each browser works this out for itself and reports
// nothing back, because viewers of different deploys or layouts would disagree.
import { isSafeSelector, rootSelector, type ElementAnchor, type TextAnchor } from "./index.js"
import { hashText, linesOf, readRange, readableText, shownParts, textRange, type TextRect } from "./text.js"

export type { TextRect } from "./text.js"

/** Where an anchor is on this page. */
export type AnchorResolution =
  | {
      /** `outdated` means the spot was found, but the content version differs from the one the anchor was made on. */
      status: "attached" | "outdated"
      /** The element, or the one that holds the words. */
      element: Element
      /** The pin's position, in CSS pixels from the root's top left corner. For words, it's where they start. */
      x: number
      y: number
    }
  /** The spot isn't on this page, so the UI lists the record separately rather than losing it. */
  | { status: "detached" }

/** A record pinned to a spot, such as a comment thread, with the anchor as it's stored. */
export interface Anchored {
  /** `null` for a record on the whole subject. */
  anchorKind: string | null
  anchor: unknown
  /** The content version the anchor was made against, such as a deploy. */
  anchorVersion: string | null
}

/**
 * The element a selector finds inside `root`, or the root itself for `:scope`. Anchors are data that other people sent,
 * so only a selector the server would accept is ever queried, and it's never inserted as HTML.
 */
function findElement(selector: unknown, root: Element): Element | null {
  if (typeof selector !== "string" || !isSafeSelector(selector)) {
    return null
  }
  return selector === rootSelector ? root : root.querySelector(selector)
}

/** Turns a point in the viewport into one from the root's top left corner. */
function fromRoot(root: Element): (point: { left: number; top: number }) => { x: number; y: number } {
  const frame = root.getBoundingClientRect()
  return ({ left, top }) => ({ x: left - frame.left + root.scrollLeft, y: top - frame.top + root.scrollTop })
}

function findSpot({ anchorKind, anchor }: Anchored, root: Element): { element: Element; x: number; y: number } | null {
  if (anchorKind === "text") {
    const found = resolveText(anchor, root)
    const [first] = found?.rects ?? []
    return found && first ? { element: found.element, x: first.x, y: first.y } : null
  }
  if (anchorKind !== "element") {
    return null
  }
  const { selector, offset } = (anchor ?? {}) as Partial<ElementAnchor>
  const element = findElement(selector, root)
  if (!element) {
    return null
  }
  const box = element.getBoundingClientRect()
  const { x, y } = fromRoot(root)(box)
  return { element, x: x + (offset?.x ?? 0) * box.width, y: y + (offset?.y ?? 0) * box.height }
}

/**
 * Finds an anchored record's spot inside `root`, the element that holds the subject's content. Returns `null` for a
 * record on the whole subject. `version` is the content version on screen, such as the deploy being viewed.
 */
export function resolveAnchor(anchored: Anchored, root: Element, version?: string | null): AnchorResolution | null {
  if (anchored.anchorKind === null) {
    return null
  }
  const spot = findSpot(anchored, root)
  if (!spot) {
    return { status: "detached" }
  }
  const outdated = Boolean(version && anchored.anchorVersion && version !== anchored.anchorVersion)
  return { status: outdated ? "outdated" : "attached", ...spot }
}

/** Words found on this page. */
export interface TextResolution {
  /** The element that holds the words. */
  element: Element
  /** The words the page shows, with line breaks and runs of spaces as one space. */
  text: string
  /** The lines they're on, in CSS pixels from the root's top left corner, for drawing a highlight. */
  rects: TextRect[]
}

/**
 * Finds a text anchor's words inside `root`. Returns `null` when the page doesn't have the same words there, such as
 * after an edit, or shows none of them.
 */
export function resolveText(anchor: unknown, root: Element): TextResolution | null {
  const { selector, start, end, hash } = (anchor ?? {}) as Partial<TextAnchor>
  const element = findElement(selector, root)
  if (!element || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    return null
  }
  const parts = textRange(element, start as number, end as number)
  if (!parts || hashText(parts.map(({ text }) => text).join("")) !== hash) {
    return null
  }
  const shown = shownParts(parts)
  if (shown.length === 0) {
    return null
  }
  const place = fromRoot(root)
  const rects = linesOf(shown).map(({ left, top, width, height }) => ({ ...place({ left, top }), width, height }))
  return { element, text: readableText(shown), rects }
}

/**
 * Builds a text anchor for words a viewer selected, from a selection's `Range`. Only the words inside `root` count.
 * Returns `null` without any, or when they're in something people type in, such as an input or a rich text editor.
 */
export function textAnchorFor(range: Range, root: Element): TextAnchor | null {
  const found = readRange(range, root)
  return found && { selector: selectorFor(found.element, root), start: found.start, end: found.end, hash: found.hash }
}

const plainName = /^[A-Za-z_][\w-]*$/

/**
 * An id React's `useId` made, such as `_r_1_`, `:r1:` or `«r1»`, or one a library built around it, such as
 * `radix-_r_1_-trigger`. React numbers them as components mount, so the next viewer can have it on another element.
 */
const generatedId = /(?:^|-)(?:_[rR]_[\da-v]+(?:H[\da-v]+)?_|[:«][rR][\da-v]+(?:H[\da-v]+)?[:»])/

/** `data-id`, `data-testid`, and any data attribute whose name ends in `-id`. */
const idAttribute = /^data-(?:testid|(?:[\w-]+-)?id)$/

/** What can identify an element, besides its own id. */
export interface SelectorOptions {
  /**
   * More data attributes that identify an element on the app's pages, such as `data-field`. `data-id`, `data-testid`
   * and names ending in `-id` always count. Leave out attributes that hold state, such as `data-status`: they can sit
   * on another element for someone else.
   */
  attributes?: readonly `data-${string}`[] | undefined
}

function unique(root: Element, selector: string, element: Element): boolean {
  const matches = root.querySelectorAll(selector)
  return matches.length === 1 && matches[0] === element
}

/**
 * A selector that finds `element` inside `root`, using only ids, data attributes and structural positions: its own id
 * or an identifying data attribute when either is unique, else its position under the nearest uniquely identified
 * ancestor, or under the root. `:scope` is the root itself.
 */
export function selectorFor(element: Element, root: Element, options: SelectorOptions = {}): string {
  if (element === root) {
    return rootSelector
  }
  const { attributes = [] } = options
  const own = ownSelector(element, root, attributes)
  if (own) {
    return own
  }
  const steps: string[] = []
  let current: Element | null = element
  while (current && current !== root) {
    const parent: Element | null = current.parentElement
    const tag = current.tagName.toLowerCase()
    const sameTag = parent ? Array.from(parent.children).filter((child) => child.tagName === current?.tagName) : []
    steps.unshift(sameTag.length > 1 ? `${tag}:nth-of-type(${sameTag.indexOf(current) + 1})` : tag)
    // Without the root in front, a position could match an earlier element that's deeper on the page.
    const anchor = parent === root ? rootSelector : parent && ownSelector(parent, root, attributes)
    if (anchor) {
      steps.unshift(anchor)
      break
    }
    current = parent
  }
  return steps.join(" > ")
}

function ownSelector(element: Element, root: Element, attributes: readonly string[]): string | null {
  const { id } = element
  if (plainName.test(id) && !generatedId.test(id) && unique(root, `#${id}`, element)) {
    return `#${id}`
  }
  for (const { name, value } of Array.from(element.attributes)) {
    // Any other data attribute may hold state, and so sit on another element for the next viewer.
    if (!idAttribute.test(name) && !attributes.includes(name)) {
      continue
    }
    if (generatedId.test(value) || /["\\\]]/.test(value)) {
      continue
    }
    const selector = `[${name}="${value}"]`
    if (isSafeSelector(selector) && unique(root, selector, element)) {
      return selector
    }
  }
  return null
}

/**
 * Builds an element anchor for a spot a viewer picked, such as by clicking: the element's selector, the point inside it
 * when given, and the viewport size. `options` go to `selectorFor`.
 */
export function elementAnchorFor(
  element: Element,
  root: Element,
  point?: { clientX: number; clientY: number },
  options?: SelectorOptions
): ElementAnchor {
  const anchor: ElementAnchor = { selector: selectorFor(element, root, options) }
  if (point) {
    const box = element.getBoundingClientRect()
    const fraction = (offset: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, offset / size)) : 0)
    anchor.offset = {
      x: Math.round(fraction(point.clientX - box.left, box.width) * 1000) / 1000,
      y: Math.round(fraction(point.clientY - box.top, box.height) * 1000) / 1000
    }
  }
  const view = element.ownerDocument.defaultView
  if (view) {
    anchor.viewport = { width: Math.round(view.innerWidth), height: Math.round(view.innerHeight) }
  }
  return anchor
}

/**
 * Calls back after layout, then whenever the page inside `root` may have moved: it resized, scrolled or changed. Returns
 * a function that stops it.
 */
export function onLayoutChange(root: Element, listener: () => void): () => void {
  const view = root.ownerDocument.defaultView
  if (!view) {
    return () => undefined
  }
  const frame = view.requestAnimationFrame(listener)
  const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(listener)
  resized?.observe(root)
  const changed = typeof MutationObserver === "undefined" ? null : new MutationObserver(listener)
  changed?.observe(root, { childList: true, subtree: true, attributes: true, characterData: true })
  view.addEventListener("resize", listener)
  view.addEventListener("scroll", listener, true)
  return () => {
    view.cancelAnimationFrame(frame)
    resized?.disconnect()
    changed?.disconnect()
    view.removeEventListener("resize", listener)
    view.removeEventListener("scroll", listener, true)
  }
}
