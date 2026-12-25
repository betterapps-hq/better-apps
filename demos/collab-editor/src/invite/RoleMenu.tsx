import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { ChevronDownIcon, UserMinusIcon } from "lucide-react"
import { useAction } from "../lib/useAction"
import { firstNameOf } from "../people/person"
import type { Member } from "../spaces/members.server"
import { invitedRoles, roleNames, type InvitedRole } from "../spaces/roles"
import { removePerson, setRole } from "../spaces/spaces.functions"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { modals } from "../ui"

interface RoleMenuProps {
  person: Member
  role: InvitedRole
}

/** Changes what someone may do, or takes them out of the space. */
export function RoleMenu({ person, role }: RoleMenuProps) {
  const { run } = useAction()
  const { announce } = useSpaceRoom()
  const userId = person.id
  const firstName = firstNameOf(person)

  async function change(picked: InvitedRole) {
    if (await run(async () => setRole({ data: { userId, role: picked } }))) {
      announce()
    }
  }

  async function remove() {
    const isSure = await modals.confirm({
      title: `Remove ${firstName}?`,
      description: "They lose every page in this space right away. What they wrote stays.",
      confirmLabel: `Remove ${firstName}`
    })
    if (isSure && (await run(async () => removePerson({ data: { userId } }), { done: `${firstName} removed` }))) {
      announce()
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button type="button" className="plain-choice" aria-label={`What ${firstName} can do: ${roleNames[role]}`} />
        }
      >
        {roleNames[role]}
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={role} onValueChange={(picked) => void change(picked as InvitedRole)}>
          {invitedRoles.map((each) => (
            <DropdownMenuRadioItem key={each} value={each} closeOnClick>
              {roleNames[each]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
          <UserMinusIcon />
          Remove from space
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
