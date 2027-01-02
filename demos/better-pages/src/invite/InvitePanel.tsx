import { useState } from "react"
import { shortLinksRepository } from "../repositories"
import type { Invitation } from "../server/features"
import type { InvitedRole } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { spaceSubject } from "../subjects"
import { LinkSettings } from "./LinkSettings"
import { PersonRow } from "./PersonRow"

/** The space's links, one for each role, and its people. */
export function InvitePanel() {
  const { id, people } = useSpace()
  const { links, state } = shortLinksRepository.views.useLinks(spaceSubject(id))
  const [role, setRole] = useState<InvitedRole>("writer")
  const link = links.find(({ metadata }) => (metadata as Invitation | null)?.role === role)
  return (
    <div className="invite-panel">
      {link ? (
        <LinkSettings link={link} onPick={setRole} />
      ) : (
        <p className="quiet">
          {state === "error" ? "The link didn’t load. Close this and try again." : "Loading the link…"}
        </p>
      )}
      <ul className="people-rows" aria-label="People">
        {people.map((person) => (
          <PersonRow key={person.id} person={person} />
        ))}
      </ul>
    </div>
  )
}
