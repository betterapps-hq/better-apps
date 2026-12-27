// Opens the app's pages at their addresses, as someone in the workspace, and does what they'd do there.
import { RouterProvider } from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { getRouter } from "../src/router"
import { alerts, modals } from "../src/ui"
import { setVisitor, type Someone } from "./visitor"

let loads = 0

/** Loads an address in the open browser with nothing kept from the page before, the way a browser loads a page. */
export async function load(address: string): Promise<void> {
  loads += 1
  const thisLoad = loads
  cleanup()
  modals.clear()
  alerts.dismissAll()
  const { pathname, search, hash } = new URL(address, window.location.href)
  window.history.pushState({}, "", `${pathname}${search}${hash}`)
  const router = getRouter()
  // The app's root renders the whole document, `<html>` included.
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })
  await waitFor(() => {
    // A page can lead to another before it's done, such as to the sign-in page.
    if (loads === thisLoad && router.state.status !== "idle") {
      throw new Error(`${address} is still loading.`)
    }
  })
}

/** Opens a page in a new browser, signed in as someone or as a visitor. */
export async function openPage(address: string, who: Someone): Promise<void> {
  setVisitor(who)
  await load(address)
}

const takesFocus = "a[href], button, input, textarea, select, [tabindex], [contenteditable='true']"

/** Clicks something the way a mouse does, which takes the focus there too. */
export const click = (element: Element) => {
  fireEvent.pointerDown(element)
  // The page can keep the focus where it is, such as in the text while a word in it is made bold.
  if (fireEvent.mouseDown(element)) {
    act(() => element.closest<HTMLElement>(takesFocus)?.focus())
  }
  fireEvent.pointerUp(element)
  fireEvent.mouseUp(element)
  fireEvent.click(element)
}

/** Presses the button with this name, once it's there. */
export const press = async (name: string | RegExp) => click(await screen.findByRole("button", { name }))

/** Picks something from the menu that a button opens. */
export async function pick(
  menu: string | RegExp,
  item: string | RegExp,
  role: "menuitem" | "menuitemradio" = "menuitem"
) {
  await press(menu)
  click(await screen.findByRole(role, { name: item }))
}

/** Types over what's in a field. */
export async function type(label: string, value: string) {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } })
}

type EditorBox = HTMLElement & { editor: Editor }

/** The editor in a comment box. */
export const editorIn = async (label: string) =>
  ((await screen.findByRole("textbox", { name: label })) as EditorBox).editor

/** Writes in a comment box, where the caret is, and gives back the box. */
export async function write(label: string, text: string): Promise<HTMLElement> {
  const { view, state } = await editorIn(label)
  // Told to the editor, which hears about typing from the browser, and a fired event doesn't type.
  act(() => {
    view.dom.focus()
    view.dispatch(state.tr.insertText(text))
  })
  return view.dom
}

/** Picks files in the window that the browser opens for a part of the page that takes them. */
export function pickFiles(within: Element, ...files: File[]) {
  fireEvent.change(within.querySelector('input[type="file"]')!, { target: { files } })
}

/** The dialog with this title, once it's open. */
export const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))

/** The part of the page with this name, once it's there. */
export const part = async (name: string) => within(await screen.findByRole("region", { name }))

/** What an element says, with its white space as it's shown. */
export const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim()

/** What each item in a list says. */
export const itemsIn = (list: Element) => [...list.children].map(textOf)
