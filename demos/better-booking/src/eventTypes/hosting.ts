import type { EventType } from "../lib/scheduling"

/** Who hosts an event type, as its form holds it: one person, or several and how they share it. */
export interface Hosting {
  way: "one" | EventType["availabilityMethod"]
  userIds: string[]
}

export const hostingOf = ({ hosts, availabilityMethod }: EventType): Hosting => ({
  way: hosts.length === 1 ? "one" : availabilityMethod,
  userIds: hosts.map(({ userId }) => userId)
})

/** What scheduling keeps of it. */
export const hostingSettings = ({ way, userIds }: Hosting) => ({
  hosts: userIds.map((userId) => ({ userId })),
  ...(way === "one" ? {} : { availabilityMethod: way })
})
