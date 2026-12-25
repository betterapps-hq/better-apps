// Picks who hosts an appointment that repeats, which is the same people on every date.
import type { Team } from "./hosting.js"

/** After this many tries, the best so far is picked. Only several groups with busy hosts take that many. */
const mostTries = 10_000

/**
 * Picks the fixed hosts and one of each group who can attend the most of some dates together. When several can, it's
 * whoever comes first in their group. `null` when a group has nobody.
 */
export function pickForDates<Member>(
  { fixed, groups }: Team<Member>,
  dates: readonly number[],
  canHost: (host: Member, date: number) => boolean
): Member[] | null {
  type Pick = { hosts: Member[]; count: number }
  let triesLeft = mostTries
  const pickFrom = (open: readonly Member[][], left: readonly number[]): Pick | null => {
    const [group, ...others] = open
    if (!group) {
      return { hosts: [], count: left.length }
    }
    let best: Pick | null = null
    for (const host of group) {
      triesLeft -= 1
      const theirs = left.filter((date) => canHost(host, date))
      // Those who attend with them can only take dates away.
      const rest: Pick | null = best && (triesLeft < 0 || theirs.length <= best.count) ? null : pickFrom(others, theirs)
      if (rest && (!best || rest.count > best.count)) {
        best = { hosts: [host, ...rest.hosts], count: rest.count }
      }
      if (best?.count === left.length) {
        break
      }
    }
    return best
  }
  const picked = pickFrom(
    groups,
    dates.filter((date) => fixed.every((host) => canHost(host, date)))
  )
  return picked && [...fixed, ...picked.hosts]
}
