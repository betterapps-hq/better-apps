import type { StandardSchemaV1 } from "better-apps"

/**
 * A kind of spot inside a subject, such as an element on a page, that a feature pins things to: a comment thread or an
 * annotation. The server checks and stores the spot as JSON, with the content version it was made against; each
 * viewer's browser finds it and decides for itself whether it still fits.
 */
export interface AnchorKind<Kind extends string = string, Value = unknown> {
  kind: Kind
  /** Checks a spot before it's stored. Keep anchors small: features cap them, such as comments at 4 KB. */
  schema: StandardSchemaV1<unknown, Value>
}

/** Declares an anchor kind and keeps its kind and value types for inference. */
export function defineAnchor<const Kind extends string, Value>(
  anchor: AnchorKind<Kind, Value>
): AnchorKind<Kind, Value> {
  return anchor
}

/** Where a record is pinned, such as a comment thread. */
export interface Anchor {
  /** A kind of spot the app set up, such as `element`. */
  kind: string
  /** The spot, as its kind describes it. */
  value: unknown
  /** The content version it was made against, such as a deploy, commit or document revision. `null` without one. */
  version: string | null
}

/** The selector of the root element itself, the one that holds the subject's content. */
export const rootSelector = ":scope"

/** A spot on a page: an element, an optional point inside it, and the viewport it was made in. */
export interface ElementAnchor {
  /**
   * Finds the element inside the root, the element that holds the subject's content. It may use only ids, data
   * attributes and structural positions. `:scope` is the root itself, and may start a selector, as in
   * `:scope > p:nth-of-type(2)`.
   */
  selector: string
  /** A point inside the element, as fractions of its width and height. */
  offset?: { x: number; y: number } | undefined
  /** The viewport the anchor was made in, in CSS pixels. */
  viewport?: { width: number; height: number } | undefined
}

const name = String.raw`[A-Za-z_][\w-]*`
const compoundPart = new RegExp(
  [
    String.raw`#${name}`,
    String.raw`\[data-[\w-]+(?:="[^"\\\]]*"|='[^'\\\]]*')?\]`,
    String.raw`:(?:nth-child|nth-of-type)\(\d{1,4}\)`,
    String.raw`:(?:first|last)-(?:child|of-type)`
  ].join("|"),
  "y"
)
const tagName = /[A-Za-z][A-Za-z0-9-]*/y
const combinator = /\s*>\s*|\s+/y

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index
  return pattern.exec(text)?.[0] ?? null
}

/** Words on a page: the element that holds them, where they start and end in its text, and a hash of them. */
export interface TextAnchor {
  /** Finds the element that holds the words, as in an element anchor. */
  selector: string
  /** Where the words start in the element's text, counted in UTF-16 code units like a string's index. */
  start: number
  /** Where they end, after the last one. */
  end: number
  /** A hash of the words, so a page can tell whether it has the same ones there. */
  hash: string
}

/**
 * Whether a selector uses only ids, data attributes, tag names and structural positions, joined by descendant or child
 * combinators, with `:scope` allowed at the start. Matching other attribute values could probe a page's content, so it's
 * refused.
 */
export function isSafeSelector(selector: string): boolean {
  if (selector.length === 0 || selector.length > 1024 || selector !== selector.trim()) {
    return false
  }
  if (selector === rootSelector) {
    return true
  }
  let index = 0
  if (selector.startsWith(rootSelector)) {
    const joined = matchAt(combinator, selector, rootSelector.length)
    if (!joined) {
      return false
    }
    index = rootSelector.length + joined.length
  }
  for (;;) {
    const start = index
    index += matchAt(tagName, selector, index)?.length ?? 0
    for (let part = matchAt(compoundPart, selector, index); part; part = matchAt(compoundPart, selector, index)) {
      index += part.length
    }
    if (index === start) {
      return false
    }
    if (index === selector.length) {
      return true
    }
    const joined = matchAt(combinator, selector, index)
    if (!joined) {
      return false
    }
    index += joined.length
  }
}

const isFraction = (value: unknown) => typeof value === "number" && value >= 0 && value <= 1
const isSize = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100_000

const selectorRule = "The selector may use only ids, data attributes and structural positions."

function readElementAnchor(value: unknown): ElementAnchor | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "An element anchor is an object."
  }
  const { selector, offset, viewport, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0) {
    return `An element anchor has no ${Object.keys(rest).join(", ")} field.`
  }
  if (typeof selector !== "string" || !isSafeSelector(selector)) {
    return selectorRule
  }
  const anchor: ElementAnchor = { selector }
  if (offset !== undefined) {
    const { x, y } = (offset ?? {}) as Record<string, unknown>
    if (!isFraction(x) || !isFraction(y)) {
      return "The offset is a point inside the element, with x and y from 0 to 1."
    }
    anchor.offset = { x: x as number, y: y as number }
  }
  if (viewport !== undefined) {
    const { width, height } = (viewport ?? {}) as Record<string, unknown>
    if (!isSize(width) || !isSize(height)) {
      return "The viewport is a width and height in whole CSS pixels."
    }
    anchor.viewport = { width: width as number, height: height as number }
  }
  return anchor
}

const isPosition = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0

function readTextAnchor(value: unknown): TextAnchor | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "A text anchor is an object."
  }
  const { selector, start, end, hash, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0) {
    return `A text anchor has no ${Object.keys(rest).join(", ")} field.`
  }
  if (typeof selector !== "string" || !isSafeSelector(selector)) {
    return selectorRule
  }
  if (!isPosition(start) || !isPosition(end) || (end as number) <= (start as number)) {
    return "The start and end are positions in the element's text, and the end comes after the start."
  }
  if (typeof hash !== "string" || !/^[0-9a-f]{14}$/.test(hash)) {
    return "The hash is the one textAnchorFor makes from the words."
  }
  return { selector, start: start as number, end: end as number, hash }
}

/** A Standard Schema for anchors, from a function that returns the anchor or what's wrong with it. */
function anchorSchema<Value extends object>(
  read: (value: unknown) => Value | string
): StandardSchemaV1<unknown, Value> {
  return {
    "~standard": {
      version: 1,
      vendor: "better-apps",
      validate: (value) => {
        const anchor = read(value)
        return typeof anchor === "string" ? { issues: [{ message: anchor }] } : { value: anchor }
      }
    }
  }
}

/** Pins to an element on a page, such as a preview deploy. Each browser finds the element with `querySelector`. */
export function elementAnchor(): AnchorKind<"element", ElementAnchor> {
  return defineAnchor<"element", ElementAnchor>({ kind: "element", schema: anchorSchema(readElementAnchor) })
}

/**
 * Pins to words on a page, such as a sentence someone selected. Each browser finds the element that holds them, and
 * shows the pin only when it has the same words there.
 */
export function textAnchor(): AnchorKind<"text", TextAnchor> {
  return defineAnchor<"text", TextAnchor>({ kind: "text", schema: anchorSchema(readTextAnchor) })
}
