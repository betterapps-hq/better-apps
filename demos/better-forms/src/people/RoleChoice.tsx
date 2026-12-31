import { RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { useId } from "react"
import { readRole, roleChoices, type Role } from "./roles"

interface RoleChoiceProps {
  value: Role
  onPick: (role: Role) => void
}

/** What someone can do, with a line about each role. */
export function RoleChoice({ value, onPick }: RoleChoiceProps) {
  const id = useId()
  return (
    <div className="stack gap-2">
      <span id={id} className="role-label">
        Role
      </span>
      <RadioGroup aria-labelledby={id} value={value} onValueChange={(picked) => onPick(readRole(String(picked)))}>
        {roleChoices.map((role) => (
          <label key={role.value} htmlFor={`${id}-${role.value}-choice`} className="choice-card">
            <RadioGroupItem
              id={`${id}-${role.value}-choice`}
              value={role.value}
              aria-labelledby={`${id}-${role.value}`}
              aria-describedby={`${id}-${role.value}-about`}
            />
            <span>
              <strong id={`${id}-${role.value}`}>{role.label}</strong>
              <span id={`${id}-${role.value}-about`} className="muted small">
                {role.about}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}
