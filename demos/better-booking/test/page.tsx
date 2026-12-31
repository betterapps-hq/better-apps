// Opens the app's pages at their addresses, as someone in the studio, and does what they'd do there.
import { RouterProvider } from "@tanstack/react-router"
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect } from "vite-plus/test"
import { getRouter } from "../src/router"
import { forgetLastPage } from "./forgetLastPage"
import { labelled } from "./labelled"
import type { openEmptyStudio, UserId } from "./studio"
import { startVisit, type Visit } from "./visit"

// A busy computer can take longer than the second that this library waits.
configure({ asyncUtilTimeout: 15_000 })

afterEach(cleanup)

/** Opens a page in a new browser, signed in as someone or as a visitor. */
export async function openPage(
  studio: ReturnType<typeof openEmptyStudio>,
  path: string,
  who: UserId | null,
  options: Pick<Partial<Visit>, "isDemo" | "answerFirst"> = {}
) {
  cleanup()
  startVisit({ studio, who, ...options })
  forgetLastPage()
  window.history.pushState({}, "", path)
  const router = getRouter()
  // The app's root renders the whole document, `<html>` included.
  render(<RouterProvider router={router} />, { container: document as never, baseElement: document as never })
  await waitFor(() => expect(router.state.status).toBe("idle"))
  return router
}

/** Someone's mouse and keyboard. They can pick any file, since a browser's window for that lets them. */
export const user = userEvent.setup({ delay: null, applyAccept: false })

export const click = async (element: HTMLElement) => user.click(element)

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
  await click(found)
}

/** Picks something from the list with this label. */
export const pick = async (label: string | RegExp, option: string | RegExp) => {
  await click(await screen.findByRole("combobox", { name: label }))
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

/** Opens what a link with this name leads to, once it's there. */
export const follow = async (name: string | RegExp) => click(await screen.findByRole("link", { name }))

/** Each of a guest's dates with its status, on the page of their booking. With one date there's no list, only its card. */
export async function myDates(): Promise<[day: string, status: string][]> {
  const card = await screen.findByRole("region", { name: /^\w+day, / })
  const list = screen.queryByRole("list", { name: "Your dates" })
  if (!list) {
    const [day] = wordsIn(within(card).getByRole("heading")).split(/, (?=\d+:)/)
    return [[day!, wordsIn(card.querySelector("[data-slot=badge]")!)]]
  }
  return within(list)
    .getAllByRole("listitem")
    .map((item) => {
      const statuses = [...item.querySelectorAll("[data-slot=badge], .visually-hidden")].map(wordsIn)
      return [wordsIn(within(item).getByRole("link")), statuses.at(-1)!]
    })
}

/** When the date that's open on a guest's booking is, such as "Monday, January 11, 9:45 to 10:30 AM". */
export const openDate = async () => wordsIn(await screen.findByRole("heading", { level: 2, name: /^\w+day, .+ to / }))
