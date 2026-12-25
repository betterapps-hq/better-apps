import type { EventType } from "../lib/scheduling"
import { firstName, joinNames } from "../lib/words"
import { PersonAvatar } from "./PersonAvatar"

interface HostNamesProps {
  hosts: readonly Pick<EventType["hosts"][number], "userId" | "name">[]
  /** How they share it. A class's hosts are all there. */
  method?: EventType["availabilityMethod"]
}

/** Who hosts something, with their initials: a name, or how several share it. */
export function HostNames({ hosts, method = "collective" }: HostNamesProps) {
  const names = hosts.map(({ name }) => name ?? "Someone who left")
  const together = hosts.length === 2 ? "Both join" : "All join"
  return (
    <span className="host-names">
      <span className="avatars">
        {hosts.map(({ userId, name }) => (
          <PersonAvatar key={userId} name={name ?? "?"} size={28} />
        ))}
      </span>
      {hosts.length > 1 ? (
        <span>
          {method === "collective" ? together : "Take turns"}
          <span className="visually-hidden">: {joinNames(names)}</span>
        </span>
      ) : (
        firstName(names[0] ?? "Nobody")
      )}
    </span>
  )
}
