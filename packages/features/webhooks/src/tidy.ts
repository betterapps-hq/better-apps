import { SourceError } from "./errors.js"

/** How many levels a payload can have in each other, which is what MySQL takes. */
const mostLevels = 100

/** A text without what no database keeps: zero characters go, and half an emoji that was cut in two becomes `�`. */
export const tidyText = (text: string): string => text.replaceAll("\0", "").replaceAll(/\p{Surrogate}/gu, "\uFFFD")

const hasJson = (value: object): value is { toJSON: () => unknown } =>
  "toJSON" in value && typeof value.toJSON === "function"

/** A payload as JSON that every database can keep, or `INVALID_BODY` for one with too many levels. */
export function tidyJson(value: unknown, level = 0): unknown {
  if (typeof value === "string") {
    return tidyText(value)
  }
  if (typeof value !== "object" || value === null) {
    return value
  }
  if (level === mostLevels) {
    throw new SourceError("INVALID_BODY")
  }
  if (hasJson(value)) {
    return tidyJson(value.toJSON(), level + 1)
  }
  if (Array.isArray(value)) {
    return value.map((item) => tidyJson(item, level + 1))
  }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [tidyText(name), tidyJson(item, level + 1)]))
}
