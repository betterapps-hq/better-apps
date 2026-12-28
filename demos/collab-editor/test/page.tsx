// Opens the app's pages at their addresses, as someone in the space, and does what they'd do there.
import { toast } from "@buildkitgg/shadcn"
import { RouterProvider } from "@tanstack/react-router"
import { act, cleanup, configure, render, screen, waitFor, within } from "@testing-library/react"
import { expect } from "vite-plus/test"
import { getRouter } from "../src/router"
import { alerts } from "../src/ui"
import { Browser } from "./browser"
import { pass } from "./clock"
import { callFrom } from "./serverFunctions"
import { typeLetters, user } from "./user"
import { whenOver, openWindow } from "./window"

configure({
  // A busy computer can take longer than the second that this library waits.
  asyncUtilTimeout: 10_000,
  // What went wrong and what the page says, without all of its elements.
  getElementError: (message) =>
    new Error(`${message?.split("\n")[0] ?? ""}\n\nThe page says: ${wordsIn(document.body)}`)
})

const desktop = { width: 1024, height: 768 }

/** Makes the window another size, such as a phone's. It's a desktop's again for the next test. */
export const resizeTo = ({ width = desktop.width, height = desktop.height }) =>
  act(() => {
    // happy-dom takes every media query as false until the first resize, so it would miss one that stops being true.
    window.dispatchEvent(new Event("resize"))
    Object.assign(window, { innerWidth: width, innerHeight: height })
    window.dispatchEvent(new Event("resize"))
  })

const leave = () => {
  cleanup()
  resizeTo(desktop)
  window.localStorage.clear()
  window.sessionStorage.clear()
}

/** Opens a page of the site in someone's browser, or in a new visitor's. */
export async function openPage(path: string, browser = new Browser()) {
  cleanup()
  // What another page said is gone with it.
  toast.close()
  alerts.dismissAll()
  whenOver(leave)
  const opened = openWindow(browser)
  callFrom(browser)
  window.history.pushState({}, "", path)
  const router = getRouter()
  // The app's root renders the whole document, `<html>` included.
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })
  // A page that needs a full load leaves before it's done.
  await waitFor(() => expect(router.state.status === "idle" || opened.wentTo.length > 0).toBe(true))
  return { ...opened, router, path: () => router.state.location.href }
}

/** Lets time go by while someone looks at the page. */
export const wait = async (ms: number) => act(async () => pass(ms))

/** Leaves the page, as closing its tab does. */
export const closePage = cleanup

export const click = async (element: Element) => user.click(element)

/** The screen itself, without the menus and lists around it that every screen has. */
export const main = () => within(screen.getByRole("main"))

type Place = Pick<typeof screen, "findByRole">

/** Presses the button with this name, once it's there. */
export const press = async (name: string | RegExp, place: Place = screen) =>
  click(await place.findByRole("button", { name }))

/** Follows the link with this name, once it's there. */
export const follow = async (name: string | RegExp, place: Place = screen) =>
  click(await place.findByRole("link", { name }))

/** Picks something from a menu, such as "Delete page" from "More". */
export const pickFrom = async (menu: string | RegExp, item: string | RegExp) => {
  await press(menu)
  await click(await findItem(item))
}

/** Something in the menu that's open. */
export const findItem = async (name: string | RegExp) =>
  waitFor(() => {
    const [found] = ["menuitem", "menuitemradio"].flatMap((role) => screen.queryAllByRole(role, { name }))
    if (!found) {
      throw new Error(`No open menu has “${String(name)}”.`)
    }
    return found
  })

/** Picks something from the list with this label. */
export const pick = async (label: string | RegExp, option: string | RegExp) => {
  await click(await screen.findByRole("combobox", { name: label }))
  await click(await screen.findByRole("option", { name: option }))
}

/** Fills in the field with this label, in place of what it had. The mark of a required field isn't part of its label. */
export const fill = async (label: string | RegExp, value: string) => {
  const isIt = (text: string) => text.replace(/ \*$/, "") === label
  await user.clear(await screen.findByLabelText(label instanceof RegExp ? label : isIt))
  await typeLetters(value)
}

/** The words in something, without what's only there to look at, such as someone's initials. */
export function wordsIn(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll("[aria-hidden=true], svg")) {
    hidden.remove()
  }
  return copy.textContent
}
