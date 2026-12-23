import { Bold, Code, Italic, Strikethrough, type LucideIcon } from "lucide-react"

/** The ways words can look that are only on or off, by what the editor calls them. */
export const marks: readonly { name: string; label: string; icon: LucideIcon }[] = [
  { name: "bold", label: "Bold", icon: Bold },
  { name: "italic", label: "Italic", icon: Italic },
  { name: "strike", label: "Strikethrough", icon: Strikethrough },
  { name: "code", label: "Code", icon: Code }
]
