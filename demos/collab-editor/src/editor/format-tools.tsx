import type { Editor } from "@tiptap/react"
import { PhoneToolbar } from "./phone-toolbar"
import { SelectionToolbar } from "./selection-toolbar"
import { useIsPhone } from "./use-is-phone"

interface FormatToolsProps {
  editor: Editor
}

/** The format buttons: over the selected words, or at the bottom of a phone. */
export function FormatTools({ editor }: FormatToolsProps) {
  return useIsPhone() ? <PhoneToolbar editor={editor} /> : <SelectionToolbar editor={editor} />
}
