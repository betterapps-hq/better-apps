/** A value as text that doesn't depend on the order of its keys, since a database can give them back in another one. */
export function toText(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner
  )
}

export const isSame = (a: unknown, b: unknown): boolean => toText(a) === toText(b)

/** The fields of an update that say something new, by name. */
export function changesIn<Fields extends object>(before: Fields, update: Partial<Fields>): (keyof Fields & string)[] {
  return (Object.keys(update) as (keyof Fields & string)[]).filter((name) => !isSame(before[name], update[name]))
}
