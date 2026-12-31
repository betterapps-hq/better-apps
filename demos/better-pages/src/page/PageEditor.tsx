import { isChangeOrigin } from "@tiptap/extension-collaboration"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"
import { useState, type FocusEvent, type MouseEvent } from "react"
import type { Doc } from "yjs"
import { useMarkedWords } from "../comments/useMarkedWords"
import type { PageComments } from "../comments/usePageComments"
import { wordsIn } from "../comments/wordsIn"
import { BlockMenu } from "../editor/BlockMenu"
import { coveredAtTop } from "../editor/coveredAtTop"
import { extensionsFor } from "../editor/extensions"
import { FormatTools } from "../editor/FormatTools"
import { OwnMark } from "../editor/OwnMark"
import { useIsSelecting } from "../editor/useIsSelecting"
import { useShareCaret } from "../editor/useShareCaret"
import { LiveMarks } from "../people/LiveMarks"
import type { Someone } from "../people/person"
import { useWriterInks } from "../people/useWriterInks"
import type { Caret } from "../roomRules"

interface PageEditorProps {
  doc: Doc
  /** Whether the viewer may change the page. */
  canWrite: boolean
  /** Whether they may comment on words they select. */
  canComment: boolean
  others: readonly Someone[]
  comments: PageComments
  /** A key was pressed. */
  onType(): void
  /** The viewer changed the page. */
  onChange(): void
  onCaret(caret: Caret): void
}

/** Pixels to keep between the caret and the edges of the window, clear of the bars at both. */
const clear = { top: coveredAtTop + 16, right: 0, bottom: 100, left: 0 }

const editorProps = {
  scrollThreshold: clear,
  scrollMargin: clear,
  // Someone who can't write still needs the focus in it, to select words with the keyboard.
  attributes: { class: "page-text", "aria-label": "Page", "aria-multiline": "true", role: "textbox", tabindex: "0" }
}

/** The page, to read, change and comment on. */
export function PageEditor(props: PageEditorProps) {
  const { doc, canWrite, canComment, others, comments, onType, onChange, onCaret } = props
  // The editor draws the whole page again for new options, and this renders each time someone moves.
  const [extensions] = useState(() => extensionsFor(doc))
  const editor = useEditor({
    extensions,
    editable: canWrite,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps,
    onCreate: ({ editor: ready }) => {
      // A new page starts with its title.
      if (canWrite && ready.state.doc.textContent === "") {
        ready.commands.focus("start")
      }
    },
    onUpdate: ({ transaction }) => {
      if (!isChangeOrigin(transaction)) {
        onType()
        onChange()
      }
    }
  })
  const [isInUse, setIsInUse] = useState(false)
  const inks = useWriterInks(others)
  const leave = ({ currentTarget, relatedTarget }: FocusEvent) => {
    // Going from the words to a tool isn't leaving. A tool's menu isn't inside the page, so it says it's one.
    const isTool = relatedTarget instanceof Element && relatedTarget.closest("[data-page-tool]") !== null
    if (!isTool && !currentTarget.contains(relatedTarget)) {
      setIsInUse(false)
    }
  }
  const openThread = ({ target }: MouseEvent) => {
    const marked = target instanceof Element ? target.closest<HTMLElement>("[data-thread]") : null
    if (marked?.dataset.thread && editor?.state.selection.empty) {
      comments.openThread(marked.dataset.thread)
    }
  }
  return (
    // The words of a comment are only a shortcut to it. The panel has every thread for the keyboard.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="sheet" style={inks} onFocus={() => setIsInUse(true)} onBlur={leave} onClick={openThread}>
      <EditorContent editor={editor} />
      {editor && (
        <Around
          editor={editor}
          canWrite={canWrite}
          canComment={canComment}
          others={others}
          comments={comments}
          onCaret={onCaret}
          isInUse={isInUse}
        />
      )}
    </div>
  )
}

interface AroundProps extends Pick<PageEditorProps, "canWrite" | "canComment" | "others" | "comments" | "onCaret"> {
  editor: Editor
  isInUse: boolean
}

/** What's drawn over the page. */
function Around({ editor, canWrite, canComment, others, comments, onCaret, isInUse }: AroundProps) {
  useShareCaret(editor, onCaret)
  useMarkedWords(editor, comments)
  // Read here and not in the tools, which only come once the page is in use: after the press that starts a selection.
  const isSelecting = useIsSelecting(editor)
  const comment = () => {
    const words = wordsIn(editor.state)
    if (words) {
      comments.start(words)
    }
  }
  return (
    <>
      <LiveMarks editor={editor} others={others} canJump />
      {canWrite && <BlockMenu editor={editor} />}
      {isInUse && (
        <>
          {canWrite && <OwnMark editor={editor} />}
          {canComment && <FormatTools editor={editor} isSelecting={isSelecting} onComment={comment} />}
        </>
      )}
    </>
  )
}
