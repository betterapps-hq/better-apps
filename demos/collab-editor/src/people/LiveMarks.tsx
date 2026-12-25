import type { Editor } from "@tiptap/react"
import { JumpToCaret } from "./JumpToCaret"
import type { Someone } from "./person"
import { useCarets } from "./useCarets"
import { WriterMark } from "./WriterMark"

interface LiveMarksProps {
  editor: Editor
  others: readonly Someone[]
  /** Whether to offer to scroll to people who are writing somewhere else in the page. */
  canJump?: boolean
}

/** Where everyone else is writing, drawn over the page so it never moves a word. */
export function LiveMarks({ editor, others, canJump = false }: LiveMarksProps) {
  const carets = useCarets(editor, others)
  return (
    <>
      <div className="marks" aria-hidden="true">
        {carets.map((placed) => (
          <WriterMark key={placed.person.id} {...placed} />
        ))}
      </div>
      {canJump && <JumpToCaret editor={editor} carets={carets} />}
    </>
  )
}
