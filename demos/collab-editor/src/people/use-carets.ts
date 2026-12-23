import type { Editor } from "@tiptap/react"
import { useCallback } from "react"
import { selectedLines, spotOf, type Line, type Spot } from "../editor/geometry"
import { findCaret } from "../editor/shared-caret"
import { useOnPage } from "../editor/use-on-page"
import type { Caret } from "../room-rules"
import type { Someone } from "./person"

/** Someone's caret and what they've selected, placed on this page. */
export interface PlacedCaret {
  person: Someone
  caret: Caret
  spot: Spot
  lines: readonly Line[]
}

const none: readonly PlacedCaret[] = []

/** The carets of everyone else who's here. */
export function useCarets(editor: Editor, others: readonly Someone[]): readonly PlacedCaret[] {
  const place = useCallback(
    ({ state, view }: Editor, before: readonly PlacedCaret[] | null): readonly PlacedCaret[] =>
      others.flatMap((person) => {
        const caret = person.metadata?.caret
        if (!caret || person.status === "away") {
          return []
        }
        const range = findCaret(state, caret)
        // Until the words around it arrive, it stays where it was.
        return range
          ? { person, caret, spot: spotOf(view, range.head), lines: selectedLines(view, range) }
          : (before?.find((each) => each.person.id === person.id) ?? [])
      }),
    [others]
  )
  return useOnPage(editor, place) ?? none
}
