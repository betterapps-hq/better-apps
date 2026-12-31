import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@buildkitgg/shadcn"
import { useTheme, type Theme } from "@buildkitgg/shadcn-theme"
import { theme } from "../ui"
import { appearances } from "./appearances"

/** Light, dark or the system's appearance, in a menu. */
export function ThemeChoice() {
  const { theme: current, setTheme } = useTheme(theme)
  return (
    <DropdownMenuRadioGroup
      value={current}
      onValueChange={(picked) => setTheme(picked as Theme)}
      aria-label="Appearance"
    >
      {appearances.map(({ value, label, icon: Icon }) => (
        <DropdownMenuRadioItem key={value} value={value} closeOnClick>
          <Icon />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}
