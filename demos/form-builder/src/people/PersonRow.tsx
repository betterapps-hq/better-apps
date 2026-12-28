import { Button } from "@buildkitgg/shadcn"
import { PersonAvatar } from "../components/PersonAvatar"
import type { TeamPerson } from "../server/organization.server"
import { RoleMenu } from "./RoleMenu"
import { roleLabel, type Role } from "./roles"

interface PersonRowProps {
  person: TeamPerson
  isYou: boolean
  /** Whether whoever looks can change them. */
  canChange: boolean
  onRole: (role: Role) => void
  onRemove: () => void
}

/** Someone in the organization, with what they can do there. */
export function PersonRow({ person: { name, email, role }, isYou, canChange, onRole, onRemove }: PersonRowProps) {
  return (
    <li className="person">
      <PersonAvatar name={name} />
      <span className="grow">
        <span className="person-name">
          <strong>{name}</strong>
          {isYou && <span className="muted small">you</span>}
        </span>
        <span className="muted small one-line">{email}</span>
      </span>
      {canChange ? (
        <>
          <RoleMenu name={name} role={role} onPick={onRole} />
          <Button variant="ghost" className="button-quiet button-sm" aria-label={`Remove ${name}`} onClick={onRemove}>
            Remove
          </Button>
        </>
      ) : (
        <span className="person-role muted">{roleLabel(role)}</span>
      )}
    </li>
  )
}
