import { useEditorState, type Editor } from "@tiptap/react"
import { Link } from "lucide-react"
import { useState, type KeyboardEvent } from "react"
import { BlockKindMenu } from "./block-kind-menu"
import { blockKinds, kindAt, plainText } from "./blocks"
import { LinkForm } from "./link-form"
import { marks } from "./marks"

interface FormatButtonsProps {
  editor: Editor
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

/** What the caret's words look like, and buttons that change it. */
export function FormatButtons({ editor }: FormatButtonsProps) {
  const [isLinking, setIsLinking] = useState(false)
  const { kind, on, address } = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      kind: kindAt(now).name,
      on: marks.filter(({ name }) => now.isActive(name)).map(({ name }) => name),
      address: (now.getAttributes("link").href as string | undefined) ?? ""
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
      <BlockKindMenu editor={editor} current={blockKinds.find(({ name }) => name === kind) ?? plainText} />
      {marks.map(({ name, label, icon: Icon }) => (
        <button
          key={name}
          type="button"
          className="format-button"
          aria-label={label}
          aria-pressed={on.includes(name)}
          onClick={() => editor.chain().focus().toggleMark(name).run()}
        >
          <Icon aria-hidden />
        </button>
      ))}
      <button
        type="button"
        className="format-button"
        aria-label="Link"
        aria-pressed={address !== ""}
        onClick={() => setIsLinking(true)}
      >
        <Link aria-hidden />
      </button>
    </div>
  )
}
