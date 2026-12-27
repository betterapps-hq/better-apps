import { act, fireEvent, screen } from "@testing-library/react"
// Writes in the page that's open, with the keyboard and the mouse.
import type { Editor } from "@tiptap/core"

/** The text of the page that's open. */
export const pageText = async () => screen.findByRole("textbox", { name: "Page" })

/** The editor that draws an element, which Tiptap leaves on it. */
export function editorOf(element: HTMLElement): Editor {
  const { editor } = element as HTMLElement & { editor?: Editor }
  if (!editor) {
    throw new Error("Nobody can write in this element.")
  }
  return editor
}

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

/** Types letters where the caret is. A browser puts them in the page itself, and the editor then reads them there. */
export async function type(element: HTMLElement, letters: string): Promise<void> {
  const { view } = editorOf(element)
  await act(async () => {
    for (const letter of letters) {
      const { from, to } = view.state.selection
      const insert = () => view.state.tr.insertText(letter, from, to)
      if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, letter, insert))) {
        view.dispatch(insert())
      }
    }
  })
}

/** Presses a key in an element, such as `Enter`. */
export const pressKey = (element: Element, key: string, held: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(element, { key, code: key, ...held })

const selectRange = async (element: HTMLElement, range: { from: number; to: number }) => {
  const editor = editorOf(element)
  await act(async () => {
    element.focus()
    editor.commands.setTextSelection(range)
  })
}

/** Selects some words of the page. */
export const select = async (element: HTMLElement, words: string) =>
  selectRange(element, rangeOf(editorOf(element), words))

/** Puts the caret right after some words. */
export async function goAfter(element: HTMLElement, words: string): Promise<void> {
  const { to } = rangeOf(editorOf(element), words)
  await selectRange(element, { from: to, to })
}
