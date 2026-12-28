import { ChevronRightIcon, MailIcon } from "lucide-react"
import { PersonAvatar } from "../components/PersonAvatar"
import type { Invitation, TeamPerson } from "../server/organization.server"
import { roleLabel } from "./roles"

interface PeopleListProps {
  people: readonly TeamPerson[]
  invitations: readonly Invitation[]
  viewerId: string
  canChange: (person: TeamPerson) => boolean
  /** Such as "Invited yesterday". */
  invitedWhen: (invitation: Invitation) => string
  onOpenPerson: (person: TeamPerson) => void
  onOpenInvitation: (invitation: Invitation) => void
}

/** The people on a phone. Each one that can be changed opens a sheet to do that. */
export function PeopleList({
  people,
  invitations,
  viewerId,
  canChange,
  invitedWhen,
  onOpenPerson,
  onOpenInvitation
}: PeopleListProps) {
  return (
    <ul className="card people">
      {people.map((person) => {
        const { id, name, email, role } = person
        const words = (
          <>
            <PersonAvatar name={name} />
            <span className="grow">
              <strong className="one-line">
                {name}
                {id === viewerId && " (you)"}
              </strong>
              <span className="muted small one-line">{email}</span>
              <span className="person-role">{roleLabel(role)}</span>
            </span>
          </>
        )
        return (
          <li key={id}>
            {canChange(person) ? (
              <button type="button" className="person" onClick={() => onOpenPerson(person)}>
                {words}
                <ChevronRightIcon className="icon" />
              </button>
            ) : (
              <div className="person">{words}</div>
            )}
          </li>
        )
      })}
      {invitations.map((invitation) => (
        <li key={invitation.id}>
          <button type="button" className="person" onClick={() => onOpenInvitation(invitation)}>
            <span className="invited" aria-hidden="true">
              <MailIcon />
            </span>
            <span className="grow">
              <strong className="one-line">{invitation.email}</strong>
              <span className="muted small">{invitedWhen(invitation)}</span>
              <span className="person-role">{roleLabel(invitation.role)}</span>
            </span>
            <ChevronRightIcon className="icon" />
          </button>
        </li>
      ))}
    </ul>
  )
}
