import { EditorContent, type Editor } from "@tiptap/react"
import type { ClipboardEvent, KeyboardEvent } from "react"
import { Face } from "../people/Face"
import { useMentionChoice, type MentionTarget } from "./useMentionChoice"

interface DraftFieldProps {
  editor: Editor | null
  target: MentionTarget
  /** Ctrl+Enter or ⌘+Enter was pressed. */
  onSubmit(): void
  /** Escape was pressed while nobody was being picked. */
  onCancel?: (() => void) | undefined
  /** Takes files pasted into the text, such as a screenshot. */
  onFiles(files: File[]): void
}

/**
 * Where a comment is written. After `@` it lists people to mention: the arrow keys move through them, Enter or Tab picks
 * one, and Escape closes the list. A live region reads out whoever Enter would pick.
 */
export function DraftField({ editor, target, onSubmit, onCancel, onFiles }: DraftFieldProps) {
  const { people, current, move, point, close, pick } = useMentionChoice(editor, target)

  /** What a key does here instead of in the text, if anything. */
  function actionOf({ key, ctrlKey, metaKey }: KeyboardEvent): (() => void) | undefined {
    const isSubmit = key === "Enter" && (ctrlKey || metaKey)
    if (current && !isSubmit) {
      const choosing: Readonly<Record<string, () => void>> = {
        ArrowDown: () => move(1),
        ArrowUp: () => move(-1),
        Enter: () => pick(current.id),
        Tab: () => pick(current.id),
        Escape: close
      }
      return choosing[key]
    }
    if (isSubmit) {
      return onSubmit
    }
    return key === "Escape" ? onCancel : undefined
  }

  function press(event: KeyboardEvent) {
    // Enter and the arrow keys belong to an input method while it's composing.
    const act = event.nativeEvent.isComposing ? undefined : actionOf(event)
    if (act) {
      event.preventDefault()
      event.stopPropagation()
      act()
    }
  }

  function paste(event: ClipboardEvent) {
    const { files, types } = event.clipboardData
    // Text copied from a document can come with a picture of itself, and the text is what's meant.
    if (files.length > 0 && !types.includes("text/plain")) {
      event.preventDefault()
      event.stopPropagation()
      onFiles([...files])
    }
  }

  return (
    <div className="draft-field" onKeyDownCapture={press} onPasteCapture={paste}>
      <EditorContent editor={editor} />
      <output className="visually-hidden">
        {current && `${current.name}, ${people.indexOf(current) + 1} of ${people.length}. Enter picks.`}
      </output>
      {people.length > 0 && (
        <ul className="mention-list machine" aria-label="People to mention">
          {people.map(({ id, name }, index) => (
            <li key={id}>
              <button
                type="button"
                tabIndex={-1}
                aria-current={id === current?.id || undefined}
                // Before the text loses the focus, and the list with it.
                onMouseDown={(event) => {
                  event.preventDefault()
                  pick(id)
                }}
                onMouseEnter={() => point(index)}
              >
                <Face person={{ userId: id, name }} size="xs" />
                {name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
