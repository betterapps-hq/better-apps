import { firstName } from "../lib/words"
import type { Hosting } from "../scheduling/types"
import { useViewer } from "../session/useViewer"
import { PersonAvatar } from "./PersonAvatar"

interface HostNamesProps {
  hostIds: readonly string[]
  hosting: Hosting
}

/** Who hosts something, with their initials: a name, or how several share it. */
export function HostNames({ hostIds, hosting }: HostNamesProps) {
  const { people } = useViewer()
  const hosts = people.filter(({ id }) => hostIds.includes(id))
  const names = hosts.map(({ name }) => name)
  const shared = { one: null, turns: "Take turns", together: hosts.length === 2 ? "Both join" : "All join" }[hosting]
  return (
    <span className="host-names">
      <span className="avatars">
        {hosts.map(({ id, name }) => (
          <PersonAvatar key={id} name={name} size={28} />
        ))}
      </span>
      {hosts.length > 1 && shared ? (
        <span>
          {shared}
          <span className="visually-hidden">: {names.join(", ")}</span>
        </span>
      ) : (
        firstName(names[0] ?? "Nobody")
      )}
    </span>
  )
}
