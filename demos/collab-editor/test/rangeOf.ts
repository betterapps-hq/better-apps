import type { Editor } from "@tiptap/core"

/** Where some words of a page are in its editor. */
export function rangeOf({ state }: Editor, words: string): { from: number; to: number } {
  let from = -1
  state.doc.descendants((node, position) => {
    const at = node.isTextblock ? node.textContent.indexOf(words) : -1
    if (from < 0 && at >= 0) {
      from = position + 1 + at
    }
    return from < 0
  })
  if (from < 0) {
    throw new Error(
      `The page doesn’t say “${words}”. It says: ${state.doc.textBetween(0, state.doc.content.size, " / ")}`
    )
  }
  return { from, to: from + words.length }
}
