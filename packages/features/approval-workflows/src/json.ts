const encoder = new TextEncoder()

/** How many bytes a value takes as JSON. */
export function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length
}

/**
 * A value as the database gives it back, such as a date as text, so the app's code sees the same one before and after
 * it's saved. `undefined` for something JSON can't hold.
 */
export function asSaved(value: unknown): unknown {
  try {
    const json = JSON.stringify(value) as string | undefined
    return json === undefined ? undefined : JSON.parse(json)
  } catch {
    return undefined
  }
}

/** JSON with every object's keys in order, so the same facts always look the same. */
export function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner
  )
}
