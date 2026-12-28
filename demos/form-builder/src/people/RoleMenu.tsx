import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { ChevronDownIcon } from "lucide-react"
import { readRole, roleChoices, roleLabel, type Role } from "./roles"

interface RoleMenuProps {
  /** Whose role it is. */
  name: string
  role: string
  onPick: (role: Role) => void
}

/** Someone's role, and a menu to give them another. */
export function RoleMenu({ name, role, onPick }: RoleMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            className="button-line button-sm"
            aria-label={`Role of ${name}: ${roleLabel(role)}`}
          />
        }
      >
        {roleLabel(role)}
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="role-menu">
        <DropdownMenuRadioGroup
          value={readRole(role)}
          onValueChange={(picked) => {
            if (picked !== role) {
              onPick(readRole(String(picked)))
            }
          }}
        >
          {roleChoices.map(({ value, label, about }) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick>
              <span className="stack">
                <span>{label}</span>
                <span className="muted small">{about}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
