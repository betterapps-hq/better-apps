import type { Serialized } from "better-apps/client"

/** The same as it will be when it's read back: dates are text, and what's `undefined` is gone. */
export function toJson<Value>(value: Value): Serialized<Value> {
  const text = JSON.stringify(value) as string | undefined
  return JSON.parse(text ?? "null")
}

/** Whether a value is still the same as JSON, so nothing in it gets lost or changes its kind. */
export const isJson = (value: unknown): boolean =>
  value === null ||
  ["string", "boolean"].includes(typeof value) ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (Array.isArray(value)
    ? value.every(isJson)
    : typeof value === "object" &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
      Object.values(value).every((item) => item === undefined || isJson(item)))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** Whether two JSON values are the same, whatever the order of their fields. A database can change that order. */
export function isSameJson(one: unknown, other: unknown): boolean {
  if (!isObject(one) || !isObject(other)) {
    return one === other
  }
  const names = Object.keys(one)
  return (
    Array.isArray(one) === Array.isArray(other) &&
    names.length === Object.keys(other).length &&
    names.every((name) => Object.hasOwn(other, name) && isSameJson(one[name], other[name]))
  )
}
