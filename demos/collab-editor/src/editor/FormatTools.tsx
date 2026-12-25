import type { Editor } from "@tiptap/react"
import { PhoneToolbar } from "./PhoneToolbar"
import { SelectionToolbar } from "./SelectionToolbar"
import { useIsPhone } from "./useIsPhone"

interface FormatToolsProps {
  editor: Editor
  /** Starts a comment on the selected words. */
  onComment(): void
}

/** The format buttons: over the selected words, or at the bottom of a phone. */
export function FormatTools(props: FormatToolsProps) {
  return useIsPhone() ? <PhoneToolbar {...props} /> : <SelectionToolbar {...props} />
}
