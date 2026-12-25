import { Toggle } from "@buildkitgg/shadcn"
import { useEditorState, type Editor } from "@tiptap/react"
import { LinkIcon, MessageSquarePlusIcon } from "lucide-react"
import { useState, type KeyboardEvent } from "react"
import { BlockKindMenu } from "./BlockKindMenu"
import { blockKinds, kindAt, plainText } from "./blocks"
import { LinkForm } from "./LinkForm"
import { marks } from "./marks"

interface FormatButtonsProps {
  editor: Editor
  /** Starts a comment on the selected words. */
  onComment(): void
}

/** Moves between the buttons of a toolbar with the arrow keys. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
  if (step === undefined) {
    return
  }
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>(".format-button")]
  const next = buttons.at((buttons.indexOf(event.target as HTMLElement) + step) % buttons.length)
  event.preventDefault()
  next?.focus()
}

/** What the caret's words look like, buttons that change it, and one to comment on them. */
export function FormatButtons({ editor, onComment }: FormatButtonsProps) {
  const [isLinking, setIsLinking] = useState(false)
  const { kind, on, address, isEditable, hasWords } = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      kind: kindAt(now).name,
      on: marks.filter(({ name }) => now.isActive(name)).map(({ name }) => name),
      address: (now.getAttributes("link").href as string | undefined) ?? "",
      isEditable: now.isEditable,
      hasWords: !now.state.selection.empty
    })
  })
  const press = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      editor.commands.focus()
    } else {
      moveFocus(event)
    }
  }

  if (isLinking) {
    return (
      <LinkForm
        editor={editor}
        address={address}
        onDone={() => {
          setIsLinking(false)
          editor.commands.focus()
        }}
      />
    )
  }
  return (
    <div className="format-buttons" role="toolbar" aria-label="Format" tabIndex={-1} onKeyDown={press}>
      {isEditable && (
        <>
          <BlockKindMenu editor={editor} current={blockKinds.find(({ name }) => name === kind) ?? plainText} />
          {marks.map(({ name, label, icon: Icon }) => (
            <Toggle
              key={name}
              className="format-button"
              aria-label={label}
              pressed={on.includes(name)}
              onPressedChange={() => editor.chain().focus().toggleMark(name).run()}
            >
              <Icon />
            </Toggle>
          ))}
          <Toggle
            className="format-button"
            aria-label="Link"
            pressed={address !== ""}
            onPressedChange={() => setIsLinking(true)}
          >
            <LinkIcon />
          </Toggle>
        </>
      )}
      {hasWords && (
        <button type="button" className="format-button format-comment" aria-label="Comment" onClick={onComment}>
          <MessageSquarePlusIcon />
          <span className="on-desktop">Comment</span>
        </button>
      )}
    </div>
  )
}
