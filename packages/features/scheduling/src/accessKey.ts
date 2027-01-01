import { queryKey, type QueryData } from "better-apps/client"

/** Only dates and search terms can change while the previous answer stays on screen. */
export function accessKey(name: string, input: object): string {
  const { from: _from, to: _to, search: _search, ...rest } = input as QueryData
  return queryKey(name, rest)
}
