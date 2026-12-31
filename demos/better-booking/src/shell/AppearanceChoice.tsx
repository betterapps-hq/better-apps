import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@buildkitgg/shadcn"
import { useTheme, type Theme } from "@buildkitgg/shadcn-theme"
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react"
import { theme } from "../ui"

const choices = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon }
] as const satisfies { value: Theme; label: string; icon: typeof SunIcon }[]

/** Light, dark or the system's appearance, in a menu. */
export function AppearanceChoice() {
  const { theme: preference, setTheme } = useTheme(theme)
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Appearance</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={preference} onValueChange={(value) => setTheme(value as Theme)}>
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
