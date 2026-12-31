import { useCursors } from "@better-apps/presence/react"
import type { RefObject } from "react"
import type { PageRoomTypes } from "../appTypes"
import { pageSubject } from "../subjects"
import { isMember } from "./person"
import { Pointer } from "./Pointer"

interface PointersProps {
  pageId: string
  /** What the mouse cursors are over. */
  surface: RefObject<HTMLElement | null>
}

/**
 * The mouse cursors of the people using theirs, over the whole page. Whoever writes has their name on their caret, so
 * nobody's is there twice. Screen readers skip them, since where a mouse is says nothing on its own. It goes beside
 * `surface` and not inside it, so a cursor that moves doesn't count as the page changing.
 */
export function Pointers({ pageId, surface }: PointersProps) {
  const cursors = useCursors<PageRoomTypes>(pageSubject(pageId), surface)
  return (
    <div className="pointers" aria-hidden="true">
      {cursors
        .filter(({ person }) => isMember(person) && person.metadata?.isPointing)
        .map((cursor) => (
          <Pointer key={cursor.person.id} {...cursor} />
        ))}
    </div>
  )
}
