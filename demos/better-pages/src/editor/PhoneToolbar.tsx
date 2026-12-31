import { useEditorState, type Editor } from "@tiptap/react"
import { FormatButtons } from "./FormatButtons"
import { keepSelection } from "./keepSelection"
import { useKeyboardHeight } from "./useKeyboardHeight"

interface PhoneToolbarProps {
  editor: Editor
  onComment(): void
}

/** The format buttons on a phone, right above its keyboard. */
export function PhoneToolbar({ editor, onComment }: PhoneToolbarProps) {
  const keyboard = useKeyboardHeight()
  // Someone who can only comment has nothing to use until they've selected words.
  const isEmpty = useEditorState({
    editor,
    selector: ({ editor: now }) => !now.isEditable && now.state.selection.empty
  })
  if (isEmpty) {
    return null
  }
  return (
    <div className="phone-toolbar machine" style={{ bottom: keyboard }} role="presentation" onMouseDown={keepSelection}>
      <FormatButtons editor={editor} onComment={onComment} />
    </div>
  )
}
