// Opens the app's pages at their addresses, as someone in the studio, and does what they'd do there.
import { toast } from "@buildkitgg/shadcn"
import { RouterProvider } from "@tanstack/react-router"
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect } from "vite-plus/test"
import { getRouter } from "../src/router"
import { authClient } from "../src/session/authClient"
import { alerts } from "../src/ui"
import type { openEmptyStudio, UserId } from "./studio"
import { startVisit, type Visit } from "./visit"

// A busy computer can take longer than the second that this library waits.
configure({ asyncUtilTimeout: 15_000 })

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
})

/** Opens a page in a new browser, signed in as someone or as a visitor. */
export async function openPage(
  studio: ReturnType<typeof openEmptyStudio>,
  path: string,
  who: UserId | null,
  options: Pick<Partial<Visit>, "isDemo" | "answerFirst"> = {}
) {
  cleanup()
  // What another page said is gone with it.
  toast.close()
  alerts.dismissAll()
  startVisit({ studio, who, ...options })
  // A new browser doesn't know yet who's signed in. Better Auth keeps that outside the page.
  authClient.$store.atoms.session!.set({ data: null, error: null, isPending: true, isRefetching: false })
  authClient.$store.notify("$sessionSignal")
  window.history.pushState({}, "", path)
  const router = getRouter()
  // The app's root renders the whole document, `<html>` included.
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })
  await waitFor(() => expect(router.state.status).toBe("idle"))
  return router
}

export const click = (element: HTMLElement) => {
  fireEvent.pointerDown(element)
  fireEvent.mouseDown(element)
  fireEvent.pointerUp(element)
  fireEvent.mouseUp(element)
  fireEvent.click(element)
}

/** Presses the button with this name, once it's there. */
export const press = async (name: string | RegExp) => click(await screen.findByRole("button", { name }))

/** Picks one of a group, such as a class's date. */
export const choose = async (name: string | RegExp) => click(await screen.findByRole("radio", { name }))

/** Ticks a box or clears it, by the words beside it. happy-dom counts a click on the box itself twice. */
export const tick = async (name: string) => click(await screen.findByText(name, { selector: "label *" }))

/** Picks something from a menu, such as "Archive" from "More for Piano lesson". */
export const pickFrom = async (menu: string | RegExp, item: string | RegExp) => {
  await press(menu)
  const found = await waitFor(() => {
    const [first] = ["menuitem", "menuitemradio"].flatMap((role) => screen.queryAllByRole(role, { name: item }))
    if (!first) {
      throw new Error(`“${String(menu)}” has no “${String(item)}”.`)
    }
    return first
  })
  click(found)
}

/** Picks something from the list with this label. */
export const pick = async (label: string | RegExp, option: string | RegExp) => {
  click(await screen.findByRole("combobox", { name: label }))
  click(await screen.findByRole("option", { name: option }))
}

/** Fills in the field with this label. */
export const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

/** The words in something, without what's only there to look at, such as someone's initials. */
export function wordsIn(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) {
    hidden.remove()
  }
  return copy.textContent
}

/** The rows of a table, each as its cells' words. */
export const rowsOf = async (name: string | RegExp) => {
  const table = await screen.findByRole("table", { name })
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map(wordsIn))
}
