import { joinNames } from "../lib/dates"
import { firstName } from "../lib/words"
import type { Hosting } from "../scheduling/types"

/** Who someone books, such as "Ada Lovelace", "Ada and Grace", or "Ada, Grace or Omar" when they take turns. */
export function describeHosts(names: readonly string[], hosting: Hosting): string {
  if (names.length < 2) {
    return names[0] ?? ""
  }
  const all = joinNames(names.map(firstName))
  return hosting === "turns" ? all.replace(/ and (\S+)$/, " or $1") : all
}
