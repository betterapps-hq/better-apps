// Writes in the page that's open, with the keyboard and the mouse.
import { act, screen } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { Selection } from "@tiptap/pm/state"
import { rangeOf } from "./rangeOf"
import { typeLetters, user } from "./user"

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

const expectFocus = (element: Element) => {
  if (document.activeElement !== element) {
    throw new Error("What's typed would go somewhere else, since this doesn't have the focus.")
  }
}

/** Types letters where the caret is. They go in the page itself, as in a browser, and the editor reads them there. */
export async function type(element: Element, letters: string): Promise<void> {
  expectFocus(element)
  await typeLetters(letters)
}

/** Presses a key in an element, such as `Enter` or `Control+Enter`. */
export async function pressKey(element: Element, keys: string): Promise<void> {
  expectFocus(element)
  const held = keys.split("+")
  const key = held.pop()
  await user.keyboard(
    `${held.map((name) => `{${name}>}`).join("")}{${key}}${held.map((name) => `{/${name}}`).join("")}`
  )
}

const selectRange = async (element: HTMLElement, range: { from: number; to: number }) => {
  const editor = editorOf(element)
  await act(async () => {
    element.focus()
    editor.commands.setTextSelection(range)
    // Puts the browser's own caret there too, where someone can write.
    editor.view.focus()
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

/** Puts the caret at the end of a field, as clicking in it does. Only a browser knows which letter is under the mouse. */
export async function goToEnd(element: HTMLElement): Promise<void> {
  const end = Selection.atEnd(editorOf(element).state.doc).to
  await selectRange(element, { from: end, to: end })
}
