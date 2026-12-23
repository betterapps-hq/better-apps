import type { Editor } from "@tiptap/react"
import { ArrowDown, ArrowUp } from "lucide-react"
import { useCallback } from "react"
import { useOnPage } from "../editor/use-on-page"
import { topBarHeight } from "../layout"
import { Avatar } from "./avatar"
import { colorsOf, firstNameOf } from "./person"
import type { PlacedCaret } from "./use-carets"

interface JumpToCaretProps {
  editor: Editor
  carets: readonly PlacedCaret[]
}

/** Goes to the nearest person who's writing where this page isn't scrolled to. */
export function JumpToCaret({ editor, carets }: JumpToCaretProps) {
  const findNearest = useCallback(
    ({ view }: Editor) => {
      const { top } = view.dom.getBoundingClientRect()
      const hidden = carets.flatMap(({ person, spot }) => {
        const above = topBarHeight - (top + spot.y + spot.height)
        const below = top + spot.y - window.innerHeight
        return above > 0 || below > 0 ? { person, y: spot.y, isAbove: above > 0, distance: Math.max(above, below) } : []
      })
      return hidden.toSorted((a, b) => a.distance - b.distance)[0] ?? null
    },
    [carets]
  )
  const nearest = useOnPage(editor, findNearest)
  if (!nearest) {
    return null
  }
  const { person, y, isAbove } = nearest
  const Arrow = isAbove ? ArrowUp : ArrowDown
  const jump = () => {
    const { top } = editor.view.dom.getBoundingClientRect()
    window.scrollBy({ top: top + y - window.innerHeight / 2 })
  }
  return (
    <button type="button" className="jump" style={colorsOf(person)} onClick={jump}>
      <Avatar person={person} />
      {firstNameOf(person)} is further {isAbove ? "up" : "down"}
      <Arrow size={17} aria-hidden />
    </button>
  )
}
