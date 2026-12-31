import { Button, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@buildkitgg/shadcn"
import { PaletteIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { formColors } from "../brand/formColors"
import { useViewer } from "../session/useViewer"
import { CoverPhoto } from "./CoverPhoto"
import { FormColor } from "./FormColor"
import { useFormDraft } from "./useFormDraft"

/** The form's cover, and what changes its photo and color. */
export function CoverButton() {
  const { draft, coverUrl } = useFormDraft()
  const { organization } = useViewer()
  const [isOpen, setOpen] = useState(false)
  return (
    <div className="editor-cover" style={formColors(draft.color ?? organization.color)}>
      {coverUrl && <img src={coverUrl} alt="" />}
      <Popover open={isOpen} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="outline" className="button-line button-sm cover-button" />}>
          <PaletteIcon />
          <span>
            Cover<span className="cover-word"> and color</span>
          </span>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} className="cover-popover is-sheet-on-phone">
          <div className="popover-heading">
            <PopoverTitle>Cover and color</PopoverTitle>
            <Button
              variant="ghost"
              className="button-quiet button-icon"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <XIcon />
            </Button>
          </div>
          <CoverPhoto />
          <FormColor />
        </PopoverContent>
      </Popover>
    </div>
  )
}
