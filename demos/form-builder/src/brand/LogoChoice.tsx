import { useFileDialog } from "@mantine/hooks"
import { ImageUpIcon } from "lucide-react"
import { useObjectUrl } from "../lib/useObjectUrl"
import { logoTypes } from "../server/recordTypes"

interface LogoChoiceProps {
  logo: File | null
  onPick: (logo: File) => void
}

/** Picks an organization's logo before the organization is there to save it on. */
export function LogoChoice({ logo, onPick }: LogoChoiceProps) {
  const url = useObjectUrl(logo)
  const dialog = useFileDialog({
    accept: logoTypes.join(","),
    multiple: false,
    resetOnOpen: true,
    onChange: (files) => {
      const [picked] = files ?? []
      if (picked) {
        onPick(picked)
      }
    }
  })
  return (
    <div className="logo-choice">
      <span className="logo-choice-picture" aria-hidden="true">
        {url ? <img src={url} alt="" /> : <ImageUpIcon />}
      </span>
      <div>
        <button type="button" className="text-link" onClick={dialog.open}>
          {logo ? "Change the logo" : "Add your logo"}
        </button>
        <p className="muted small">{logo ? logo.name : "We’ll suggest your color from it. It can wait."}</p>
      </div>
    </div>
  )
}
