import type { EventType } from "./scheduling"
import { firstName, joinNames } from "./words"

type HostsOf = readonly Pick<EventType["hosts"][number], "name">[]

/** Such as "Ada Lovelace and Grace Hopper". */
export const hostNames = (hosts: HostsOf) => joinNames(hosts.map(({ name }) => name ?? "someone who left"))

const either = new Intl.ListFormat("en-GB", { type: "disjunction" })

/** Who someone books: "Ada Lovelace", "Ada and Grace", or "Ada, Grace or Omar" when it's one of them. */
export function describeHosts(hosts: HostsOf, method: EventType["availabilityMethod"]): string {
  if (hosts.length < 2) {
    return hostNames(hosts)
  }
  const names = hosts.map(({ name }) => firstName(name ?? "someone who left"))
  return method === "collective" ? joinNames(names) : either.format(names)
}
