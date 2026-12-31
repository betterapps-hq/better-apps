import { Button } from "@buildkitgg/shadcn"
import { UserMinusIcon } from "lucide-react"
import { Sheet } from "../dialogs/Sheet"
import type { TeamPerson } from "../server/organization.server"
import { RoleChoice } from "./RoleChoice"
import { readRole, type Role } from "./roles"

interface PersonSheetProps {
  person: TeamPerson
  onRole: (role: Role) => void
  onRemove: () => void
  onClose: () => void
}

/** What can be changed about someone, on a phone. */
export function PersonSheet({ person: { name, email, role }, onRole, onRemove, onClose }: PersonSheetProps) {
  return (
    <Sheet title={name} about={email} onClose={onClose}>
      <RoleChoice
        value={readRole(role)}
        onPick={(picked) => {
          if (picked !== role) {
            onRole(picked)
          }
        }}
      />
      <Button variant="ghost" className="button-bad button-wide button-big" onClick={onRemove}>
        <UserMinusIcon />
        Remove from the team
      </Button>
    </Sheet>
  )
}
