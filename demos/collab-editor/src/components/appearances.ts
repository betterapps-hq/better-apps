import type { Theme } from "@buildkitgg/shadcn-theme"
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react"

export const appearances = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon }
] as const satisfies { value: Theme; label: string; icon: typeof SunIcon }[]
