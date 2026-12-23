import type { Editor } from "@tiptap/react"
import { useCallback, useState } from "react"
import { newBlocks, type BlockKind } from "./blocks"
import { spotOf } from "./geometry"
import { useOnPage } from "./use-on-page"

/** The "/" somebody typed at the start of a line, what they typed after it, and where. */
function findSlash({ state, view, isFocused }: Editor) {
  const { $from, empty } = state.selection
  const [, filter] = /^\/([\p{L} -]*)$/u.exec($from.parent.textContent) ?? []
  const isOne = isFocused && empty && filter !== undefined && $from.parent.type.name === "paragraph"
  return isOne ? { filter, start: $from.start(), spot: spotOf(view, $from.pos) } : null
}

/** Which blocks the "/" on the caret's line offers, and which one is chosen. */
export function useSlash(editor: Editor) {
  const slash = useOnPage(editor, findSlash)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const [chosen, setChosen] = useState(0)
  const filter = slash?.filter.trim().toLowerCase() ?? ""
  const options =
    slash && slash.start !== dismissedAt ? newBlocks.filter(({ label }) => label.toLowerCase().includes(filter)) : []

  if (!slash && (dismissedAt !== null || chosen !== 0)) {
    setDismissedAt(null)
    setChosen(0)
  }

  const insert = useCallback(
    ({ apply }: BlockKind) => {
      if (slash) {
        const words = { from: slash.start, to: slash.start + slash.filter.length + 1 }
        apply(editor.chain().focus().deleteRange(words)).run()
      }
    },
    [editor, slash]
  )
  return {
    slash: options.length > 0 ? slash : null,
    options,
    active: Math.min(chosen, options.length - 1),
    choose: setChosen,
    insert,
    dismiss: () => setDismissedAt(slash?.start ?? null)
  }
}
