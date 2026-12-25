// Who of an event type's hosts attends: all of them, or the fixed ones and one from each group.
import { unique } from "./engine.js"
import type { AvailabilityMethod } from "./records.js"
import type { EventTypeHostRow } from "./schema.js"

/** The hosts who attend every time, and the groups that one attends from each. */
export type Team<Member> = { fixed: Member[]; groups: Member[][] }

type Placed = Pick<EventTypeHostRow, "userId" | "isFixed" | "group">

/** Hosts without a group are a group together. */
export function teamOf<Member extends Placed>(method: AvailabilityMethod, hosts: readonly Member[]): Team<Member> {
  const isEveryTime = ({ isFixed }: Member) => isFixed || method === "collective"
  const others = hosts.filter((host) => !isEveryTime(host))
  return {
    fixed: hosts.filter(isEveryTime),
    groups: unique(others.map(({ group }) => group)).map((group) => others.filter((host) => host.group === group))
  }
}

/** How many of a team attend one event. */
export const sizeOf = ({ fixed, groups }: Team<unknown>): number => fixed.length + groups.length

/** The people of a team who host every event: the fixed ones, and whoever is alone in a group. */
export const alwaysIn = <Member>({ fixed, groups }: Team<Member>): Member[] => [
  ...fixed,
  ...groups.filter(({ length }) => length === 1).flat()
]

export const everyoneIn = <Member>({ fixed, groups }: Team<Member>): Member[] => [...fixed, ...groups.flat()]

/** The team when one host is named: they attend, and nobody else from their group. */
export function withHost<Member extends Placed>({ fixed, groups }: Team<Member>, userId: string): Team<Member> {
  const isNamed = (host: Member) => host.userId === userId
  return { fixed, groups: groups.map((group) => (group.some(isNamed) ? group.filter(isNamed) : group)) }
}

type Turn = Pick<EventTypeHostRow, "userId" | "lastTurnAt">

/** Whoever was booked longest ago first. Two who waited equally long go by their ids, so it's the same every time. */
export const byTurn = <Member extends Turn>(hosts: readonly Member[]): Member[] =>
  [...hosts].sort(
    (a, b) => (a.lastTurnAt?.getTime() ?? 0) - (b.lastTurnAt?.getTime() ?? 0) || (a.userId < b.userId ? -1 : 1)
  )

/** The team with only the half of each group that was booked longest ago, which `maxFairness` shows the slots of. */
export function longestAgo<Member extends Turn & { isMember: boolean }>({ fixed, groups }: Team<Member>): Team<Member> {
  return {
    fixed,
    groups: groups.map((group) => {
      const members = byTurn(group.filter(({ isMember }) => isMember))
      return members.slice(0, Math.ceil(members.length / 2))
    })
  }
}
