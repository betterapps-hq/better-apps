// Turns the caret in this tab into one others can place in their copy of the page, and back.
import type { EditorState } from "@tiptap/pm/state"
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding
} from "@tiptap/y-tiptap"
import { createRelativePositionFromJSON, relativePositionToJSON } from "yjs"
import type { Caret } from "../roomRules"

/** Where a caret is in this tab's copy. `head` is the end that moves, and what's selected is between the two. */
export interface CaretRange {
  anchor: number
  head: number
}

/** The ends of a caret, as tabs share them. */
type Places = Pick<Caret, "anchor" | "head">

const bindingOf = (state: EditorState) =>
  (ySyncPluginKey.getState(state) as { binding: ProsemirrorBinding } | undefined)?.binding

/** This tab's own caret, or another range, to share. `null` until the editor has the text. */
export function shareCaret(state: EditorState, { anchor, head }: CaretRange = state.selection): Places | null {
  const binding = bindingOf(state)
  if (!binding) {
    return null
  }
  const place = (position: number) =>
    relativePositionToJSON(
      absolutePositionToRelativePosition(position, binding.type, binding.mapping)
    ) as Caret["anchor"]
  return { anchor: place(anchor), head: place(head) }
}

/** Where someone's caret is, or `null` when this tab doesn't have the words around it yet. */
export function findCaret(state: EditorState, caret: Places): CaretRange | null {
  const binding = bindingOf(state)
  if (!binding) {
    return null
  }
  const find = (place: Caret["anchor"]) => {
    const found = relativePositionToAbsolutePosition(
      binding.doc,
      binding.type,
      createRelativePositionFromJSON(place),
      binding.mapping
    )
    return found === null ? null : Math.min(found, state.doc.content.size)
  }
  const anchor = find(caret.anchor)
  const head = find(caret.head)
  return anchor === null || head === null ? null : { anchor, head }
}
