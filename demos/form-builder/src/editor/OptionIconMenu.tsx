import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { BanIcon, ImagePlusIcon } from "lucide-react"
import { optionIcons } from "../questions/optionIcons"

interface OptionIconMenuProps {
  name: string
  icon: string | null
  onPick: (icon: string | null) => void
}

/** The small picture beside an option. */
export function OptionIconMenu({ name, icon, onPick }: OptionIconMenuProps) {
  const picked = icon ? optionIcons[icon] : undefined
  const Icon = picked?.icon ?? ImagePlusIcon
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={`tile option-icon ${picked ? "" : "is-empty"}`}
        aria-label={`Picture for ${name}, ${picked ? picked.label : "none"}`}
      >
        <Icon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="icon-menu is-sheet-on-phone">
        <p className="menu-title">Pick a picture</p>
        <div className="icon-grid">
          {Object.entries(optionIcons).map(([key, { label, icon: Each }]) => (
            <DropdownMenuItem
              key={key}
              className={key === icon ? "is-picked" : ""}
              aria-label={label}
              title={label}
              onClick={() => onPick(key)}
            >
              <Each />
            </DropdownMenuItem>
          ))}
        </div>
        {picked && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onPick(null)}>
              <BanIcon />
              No picture
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
