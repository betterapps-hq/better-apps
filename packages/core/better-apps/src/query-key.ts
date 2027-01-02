import type { QueryData } from "./query-store.js"

/** Keys ignore the order of top-level filters and omit undefined values. */
export function queryKey(name: string, input: object): string {
  const entries = Object.entries(input).filter(([, value]) => value !== undefined)
  entries.sort(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([name, Object.fromEntries(entries)])
}

/** Recover the call and its serialized input from a key produced by queryKey. */
export function parseQueryKey<Name extends string = string, Input extends object = QueryData>(key: string) {
  const [name, input] = JSON.parse(key) as [Name, Input]
  return { name, input }
}
