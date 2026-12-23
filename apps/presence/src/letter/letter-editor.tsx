import { isChangeOrigin } from "@tiptap/extension-collaboration"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"
import { useState, type CSSProperties, type FocusEvent } from "react"
import type { Doc } from "yjs"
import { BlockMenu } from "../editor/block-menu"
import { extensionsFor } from "../editor/extensions"
import { FormatTools } from "../editor/format-tools"
import { inkVariable } from "../editor/fresh-ink"
import { OwnMark } from "../editor/own-mark"
import { useShareCaret } from "../editor/use-share-caret"
import { topBarHeight } from "../layout"
import { LiveMarks } from "../people/live-marks"
import { colorOf, type Someone } from "../people/person"
import type { Caret } from "../room-rules"

interface LetterEditorProps {
  doc: Doc
  others: readonly Someone[]
  onType(): void
  onCaret(caret: Caret): void
}

/** The colors new words start in, by the number Yjs gives each person's page. */
const inksOf = (others: readonly Someone[]) =>
  Object.fromEntries(
    others.flatMap((person) => (person.metadata ? [[inkVariable(person.metadata.writer), colorOf(person)]] : []))
  ) as CSSProperties

/** Pixels to keep between the caret and the edges of the window, clear of the bars at both. */
const clear = { top: topBarHeight + 16, right: 0, bottom: 100, left: 0 }

const editorProps = {
  scrollThreshold: clear,
  scrollMargin: clear,
  attributes: { class: "letter", "aria-label": "Letter", "aria-multiline": "true", role: "textbox" }
}

/** The letter, to read and change. */
export function LetterEditor({ doc, others, onType, onCaret }: LetterEditorProps) {
  // The editor draws the whole letter again for new options, and this renders each time someone moves.
  const [extensions] = useState(() => extensionsFor(doc))
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps,
    onUpdate: ({ transaction }) => {
      if (!isChangeOrigin(transaction)) {
        onType()
      }
    }
  })
  const [isInUse, setIsInUse] = useState(false)
  const leave = ({ currentTarget, relatedTarget }: FocusEvent) => {
    // Going from the words to a tool isn't leaving.
    if (!currentTarget.contains(relatedTarget)) {
      setIsInUse(false)
    }
  }
  return (
    <div className="sheet" style={inksOf(others)} onFocus={() => setIsInUse(true)} onBlur={leave}>
      <EditorContent editor={editor} />
      {editor && <Around editor={editor} others={others} onCaret={onCaret} isInUse={isInUse} />}
    </div>
  )
}

interface AroundProps extends Pick<LetterEditorProps, "others" | "onCaret"> {
  editor: Editor
  isInUse: boolean
}

/** What's drawn over the letter. */
function Around({ editor, others, onCaret, isInUse }: AroundProps) {
  useShareCaret(editor, onCaret)
  return (
    <>
      <LiveMarks editor={editor} others={others} />
      <BlockMenu editor={editor} />
      {isInUse && (
        <>
          <OwnMark editor={editor} />
          <FormatTools editor={editor} />
        </>
      )}
    </>
  )
}
