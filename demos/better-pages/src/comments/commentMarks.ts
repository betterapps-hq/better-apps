// Marks the words that comments are about. The marks only show in this tab, so nothing is added to the page itself.
import { Extension, type Editor } from "@tiptap/core"
import { isChangeOrigin } from "@tiptap/extension-collaboration"
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { findCaret } from "../editor/sharedCaret"
import type { Words } from "./wordsAnchor"

/** A thread's words, to mark in the page. */
export interface MarkedWords extends Pick<Words, "anchor" | "head"> {
  threadId: string
  /** Whether it's the thread that's open. */
  isActive: boolean
}

interface Marks {
  words: readonly MarkedWords[]
  shown: DecorationSet
}

const key = new PluginKey<Marks>("commentMarks")

function place(state: Pick<EditorState, "doc">, words: readonly MarkedWords[]): DecorationSet {
  return DecorationSet.create(
    state.doc,
    words.flatMap(({ threadId, isActive, ...ends }) => {
      const range = findCaret(state as EditorState, ends)
      // Someone may have deleted the words. The thread still quotes them.
      return range && range.anchor !== range.head
        ? Decoration.inline(Math.min(range.anchor, range.head), Math.max(range.anchor, range.head), {
            class: isActive ? "commented active" : "commented",
            "data-thread": threadId
          })
        : []
    })
  )
}

export const CommentMarks = Extension.create({
  name: "commentMarks",
  addProseMirrorPlugins: () => [
    new Plugin<Marks>({
      key,
      state: {
        init: () => ({ words: [], shown: DecorationSet.empty }),
        apply(transaction, marks, _before, state) {
          const words = transaction.getMeta(key) as readonly MarkedWords[] | undefined
          if (words) {
            return { words, shown: place(state, words) }
          }
          if (!transaction.docChanged) {
            return marks
          }
          // A change from someone else replaces whole blocks, so the words are looked up again. The shared text has the
          // viewer's own changes only after the editor does, so until then the marks move along with them.
          return isChangeOrigin(transaction)
            ? { ...marks, shown: place(state, marks.words) }
            : { ...marks, shown: marks.shown.map(transaction.mapping, transaction.doc) }
        }
      },
      props: { decorations: (state) => key.getState(state)?.shown }
    })
  ]
})

/** Marks these words in place of the ones that are marked now. */
export function markWords(editor: Editor, words: readonly MarkedWords[]) {
  editor.view.dispatch(editor.state.tr.setMeta(key, words).setMeta("addToHistory", false))
}

/** The marked words of a thread, where they're shown. */
export const findMark = (editor: Editor, threadId: string) =>
  editor.view.dom.querySelector<HTMLElement>(`[data-thread="${CSS.escape(threadId)}"]`)
