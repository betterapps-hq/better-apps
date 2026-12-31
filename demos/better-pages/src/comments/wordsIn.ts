import type { EditorState } from "@tiptap/pm/state"
import { shareCaret } from "../editor/sharedCaret"
import { mostQuoted, type Words } from "./wordsAnchor"

/** The words that are selected, as a comment points at them, or `null` when there are none. */
export function wordsIn(state: EditorState): Words | null {
  const { from, to } = state.selection
  const ends = shareCaret(state, { anchor: from, head: to })
  const quote = state.doc.textBetween(from, to, " ").trim().slice(0, mostQuoted)
  return ends && quote ? { ...ends, quote } : null
}
