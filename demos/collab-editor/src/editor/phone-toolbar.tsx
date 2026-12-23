import type { Editor } from "@tiptap/react"
import { FormatButtons } from "./format-buttons"
import { keepSelection } from "./keep-selection"
import { useKeyboardHeight } from "./use-keyboard-height"

interface PhoneToolbarProps {
  editor: Editor
}

/** The format buttons on a phone, right above its keyboard. */
export function PhoneToolbar({ editor }: PhoneToolbarProps) {
  const keyboard = useKeyboardHeight()
  return (
    <div className="phone-toolbar" style={{ bottom: keyboard }} onPointerDown={keepSelection}>
      <FormatButtons editor={editor} />
    </div>
  )
}
