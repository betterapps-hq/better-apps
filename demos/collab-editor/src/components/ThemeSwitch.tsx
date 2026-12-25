import { ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { useTheme, type Theme } from "@buildkitgg/shadcn-theme"
import { theme } from "../ui"
import { appearances } from "./appearances"

/** Light, dark or the system's appearance, side by side. */
export function ThemeSwitch() {
  const { theme: current, setTheme } = useTheme(theme)
  return (
    <ToggleGroup
      className="theme-switch"
      aria-label="Appearance"
      value={[current]}
      onValueChange={([picked]) => picked && setTheme(picked as Theme)}
    >
      {appearances.map(({ value, label, icon: Icon }) => (
        <ToggleGroupItem key={value} value={value}>
          <Icon />
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
