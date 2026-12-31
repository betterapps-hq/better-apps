import type { Editor } from "@tiptap/react"

export interface MentionQuery {
  /** Where the `@` is. */
  from: number
  /** What's typed after it. */
  term: string
}

/** The name being typed after an `@` just before the caret, if there's one. */
export function mentionQueryIn(editor: Editor): MentionQuery | null {
  const { $from, empty } = editor.state.selection
  if (!empty || !editor.isFocused) {
    return null
  }
  // Someone mentioned already isn't text, and counts as one character.
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\uFFFC")
  const term = /(?:^|[\s\uFFFC(])@([\p{L}\p{N}._-]{0,30})$/u.exec(before)?.[1]
  return term === undefined ? null : { from: $from.pos - term.length - 1, term }
}
