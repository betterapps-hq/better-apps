import { useCursors } from "@better-apps/presence/react"
import type { RefObject } from "react"
import { subjectOf, type Letter } from "../letters"
import type { LetterTypes } from "./person"
import { Pointer } from "./pointer"

interface PointersProps {
  letter: Letter
  page: RefObject<HTMLElement | null>
}

/**
 * The mouse cursors of the people using theirs, over the whole page. Whoever writes has their name on their caret, so
 * nobody's is there twice. Screen readers skip them, since where a mouse is says nothing on its own. It goes beside
 * `page` and not inside it, so a cursor that moves doesn't count as the page changing.
 */
export function Pointers({ letter, page }: PointersProps) {
  const cursors = useCursors<LetterTypes>(subjectOf(letter), page)
  return (
    <div className="pointers" aria-hidden="true">
      {cursors
        .filter(({ person }) => person.metadata?.isPointing)
        .map((cursor) => (
          <Pointer key={cursor.person.id} {...cursor} />
        ))}
    </div>
  )
}
