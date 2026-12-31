// Opens the app's pages at their addresses, as someone in the café, and does what they'd do there.
import { RouterProvider } from "@tanstack/react-router"
import { cleanup, configure, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, vi } from "vite-plus/test"
import { getRouter } from "../src/router"
import { currentBrowser, newBrowser, type Browser } from "./browser"
import { forgetLastPage } from "./forgetLastPage"
import { labelled } from "./labelled"
import { appOrigin } from "./origins"
import { signInAs, type Person } from "./samples"

configure({
  // A busy computer can take longer than the second that this library waits.
  asyncUtilTimeout: 15_000,
  // What the page says is enough to see what's wrong. The library would print all of its HTML.
  getElementError: (message) => new Error(`${message ?? "Not found."}\n\nThe page says: ${wordsIn(document.body)}`)
})

afterEach(cleanup)

declare const window: globalThis.Window & typeof globalThis & { happyDOM: { setURL: (url: string) => void } }

interface PageOptions extends Pick<Browser, "answerFirst"> {
  /** Whether the page is on a phone. */
  isPhone?: boolean
}

/** Opens a page in a new browser, signed in as someone or as a visitor. */
export async function openPage(address: string, who: Person | null = null, { isPhone, answerFirst }: PageOptions = {}) {
  const url = new URL(address, appOrigin)
  const browser = newBrowser(url.origin)
  localStorage.clear()
  if (who) {
    await signInAs(who)
  }
  browser.answerFirst = answerFirst
  showOn(isPhone ? "phone" : "computer")
  return openAgain(address)
}

/** Loads a page with a full load, in the same browser. */
export async function openAgain(address: string) {
  cleanup()
  const url = new URL(address, currentBrowser().origin)
  forgetLastPage()
  window.happyDOM.setURL(url.href)
  vi.stubGlobal("origin", url.origin)
  const router = getRouter()
  // The app's root renders the whole document, `<html>` included.
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })
  await waitFor(() => expect(router.state.status).toBe("idle"))
  return router
}

/** Gives the window the size of a phone or a computer. */
export function showOn(device: "phone" | "computer"): void {
  Object.assign(window, { innerWidth: device === "phone" ? 390 : 1280, innerHeight: 844 })
}

/** Someone's mouse and keyboard. They can pick any file, since a browser's window for that lets them. */
export const user = userEvent.setup({ delay: null, applyAccept: false })

export const click = async (element: HTMLElement) => user.click(element)

/** Presses the button with this name, once it's there. */
export const press = async (name: string | RegExp) => click(await screen.findByRole("button", { name }))

/** Opens what a link with this name leads to, once it's there. */
export const follow = async (name: string | RegExp) => click(await screen.findByRole("link", { name }))

/** Picks something from a menu, such as "Duplicate" from "More for What’s broken?". */
export const pickFrom = async (menu: string | RegExp, item: string | RegExp) => {
  await press(menu)
  const found = await waitFor(() => {
    const [first] = ["menuitem", "menuitemradio", "menuitemcheckbox"].flatMap((role) =>
      screen.queryAllByRole(role, { name: item })
    )
    if (!first) {
      throw new Error(`“${String(menu)}” has no “${String(item)}”.`)
    }
    return first
  })
  await click(found)
}

/** Picks an option from the list with this label. */
export const pickOption = async (label: string, option: string) => {
  await click(screen.getByRole("combobox", { name: label }))
  await click(await screen.findByRole("option", { name: option }))
}

/** Fills in the field with this label, in place of what it had. */
export const type = async (label: string | RegExp, value: string) => {
  const field = screen.getByLabelText(typeof label === "string" ? labelled(label) : label)
  await user.clear(field)
  if (value) {
    // These two start the name of a key, unless they're there twice.
    await user.type(field, value.replaceAll(/[{[]/g, "$&$&"))
  }
}

/** What the field with this label has in it. */
export const valueOf = (label: string | RegExp): string =>
  screen.getByLabelText<HTMLInputElement>(typeof label === "string" ? labelled(label) : label).value

/** The words in something, without what's only there to look at. */
export function wordsIn(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) {
    hidden.remove()
  }
  return copy.textContent
}

/** Whether the page says something, such as "Saved", once it does. */
export const isShown = async (words: string | RegExp) => (await screen.findAllByText(words)).length > 0

/** Where the page left for with a full load, once it has. */
export const wentTo = async (address: string) => waitFor(() => expect(currentBrowser().wentTo.at(-1)).toBe(address))

/** Refuses every request to this part of the site from now on: "/api/auth/", or "/_serverFn/" for the app's own calls. */
export function refuse(path: string, message: string): void {
  currentBrowser().answerFirst = refusing(path, message)
}

/** Takes the connection away, until `allow` brings it back. */
export function goOffline(): void {
  currentBrowser().answerFirst = () => {
    throw new TypeError("Failed to fetch")
  }
}

/** Lets requests through again. */
export function allow(): void {
  currentBrowser().answerFirst = undefined
}

/** Refuses every request to this part of the site, in the site's own words. */
export const refusing =
  (path: string, message = "Something went wrong. Try again.") =>
  (request: Request): Response | undefined =>
    new URL(request.url).pathname.startsWith(path)
      ? Response.json({ message, error: { message } }, { status: 500 })
      : undefined
