import type { Editor } from "@tiptap/react"
import { JumpToCaret } from "./jump-to-caret"
import type { Someone } from "./person"
import { useCarets } from "./use-carets"
import { WriterMark } from "./writer-mark"

interface LiveMarksProps {
  editor: Editor
  others: readonly Someone[]
}

/** Where everyone else is writing, drawn over the letter so it never moves a word. */
export function LiveMarks({ editor, others }: LiveMarksProps) {
  const carets = useCarets(editor, others)
  return (
    <>
      <div className="marks" aria-hidden="true">
        {carets.map((placed) => (
          <WriterMark key={placed.person.id} {...placed} />
        ))}
      </div>
      <JumpToCaret editor={editor} carets={carets} />
    </>
  )
}
