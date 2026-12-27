// Opens the app's pages at their addresses, as someone in an organization, and does what they'd do there.
import { RouterProvider } from "@tanstack/react-router"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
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

/** Someone's mouse and keyboard. They can pick any file, since a browser's window for that lets them. */
const user = userEvent.setup({ delay: null, applyAccept: false })

export const click = async (element: Element) => user.click(element)

export const clickTwice = async (element: Element) => user.dblClick(element)

export const hover = async (element: Element) => user.hover(element)

/** Presses keys, in whatever has the focus. */
export const keys = async (pressed: string) => user.keyboard(pressed)

/** Presses the button with this name, once it's there. */
export const press = async (name: string | RegExp) => click(await screen.findByRole("button", { name }))

/** Picks something from the menu that a button opens. */
export async function pick(
  menu: string | RegExp,
  item: string | RegExp,
  role: "menuitem" | "menuitemradio" = "menuitem"
) {
  await press(menu)
  await click(await screen.findByRole(role, { name: item }))
}

/** Finds a field by its label, without the mark that a required one has. */
export const labeled = (label: string) => (text: string) => text.replace(/ \*$/, "") === label

/** Types over what's in a field. */
export async function type(label: string, value: string) {
  const field = await screen.findByLabelText(labeled(label))
  await user.clear(field)
  if (value) {
    // These two start the name of a key, unless they're there twice.
    await user.type(field, value.replaceAll(/[{[]/g, "$&$&"))
  }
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
export const pickFiles = async (within: Element, ...files: File[]) =>
  user.upload(within.querySelector<HTMLInputElement>('input[type="file"]')!, files)

/** The dialog with this title, once it's open. */
export const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))

/** The part of the page with this name, once it's there. */
export const part = async (name: string) => within(await screen.findByRole("region", { name }))

/** What an element says, with its white space as it's shown. */
export const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim()

/** What each item in a list says. */
export const itemsIn = (list: Element) => [...list.children].map(textOf)
