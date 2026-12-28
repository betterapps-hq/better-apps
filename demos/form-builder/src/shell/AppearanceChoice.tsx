import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@buildkitgg/shadcn"
import { useTheme, type Theme } from "@buildkitgg/shadcn-theme"
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react"
import { theme } from "../ui"

const choices = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "Auto", icon: MonitorIcon }
] as const satisfies { value: Theme; label: string; icon: typeof SunIcon }[]

/** Light, dark or as the system is, in a menu. The menu stays open, so people see what they picked. */
export function AppearanceChoice() {
  const { theme: preference, setTheme } = useTheme(theme)
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Light or dark</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        className="appearance"
        value={preference}
        onValueChange={(value) => setTheme(value as Theme)}
      >
        {choices.map(({ value, label, icon: Icon }) => (
          <DropdownMenuRadioItem key={value} value={value}>
            <Icon />
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  )
}
