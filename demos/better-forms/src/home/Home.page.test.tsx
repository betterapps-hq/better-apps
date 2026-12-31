import { form } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import {
  allow,
  click,
  follow,
  openAgain,
  openPage,
  pickFrom,
  press,
  refuse,
  isShown,
  type,
  user,
  valueOf,
  wordsIn
} from "../../test/page"
import { sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

const rows = () => [...document.querySelectorAll(".form-row")].map((row) => wordsIn(row))
const namesOf = async () => (await db.select().from(form)).map(({ draft }) => draft.name)

it("shows each form with its address and how many answered it", async () => {
  await openPage("/", "Alex")
  expect(rows()[0]).toContain("forms.harbor-repair.example.com/whats-broken")
  expect(rows()[0]).toContain("2 changes aren’t published")
  expect(rows()[0]).toContain("38 answers3 today")
  expect(rows()[2]).toContain("214 people1 this week")
  expect(rows()[3]).toContain("Closed Dec 20")
  expect(rows()[4]).toContain("Only your team sees it")
})

it("leads from the latest answers to each one", async () => {
  const router = await openPage("/", "Theo")
  await follow(/My gran’s toaster.*Priya Nair/)
  expect(await isShown("From “Library poster”")).toBe(true)
  expect(router.state.location.pathname).toMatch(/\/answers$/)
})

it("finds a form by its name", async () => {
  await openPage("/", "Alex")
  await user.type(screen.getByRole("searchbox", { name: "Search forms" }), "VOL")
  expect(rows()).toHaveLength(1)
  await user.type(screen.getByRole("searchbox", { name: "Search forms" }), "x")
  expect(await isShown("No form is called “VOLx”.")).toBe(true)
})

it("makes a form from a template", async () => {
  const router = await openPage("/", "Theo")
  await follow("New form")
  await press(/^Blank/)
  await waitFor(() => expect(router.state.location.pathname).toMatch(/\/questions$/))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("The form’s name")))
})

it("makes a form from another one", async () => {
  await openPage("/new", "Alex")
  await press("Volunteer on a Saturday")
  await waitFor(() => expect(valueOf("The form’s name")).toBe("Volunteer on a Saturday (copy)"))
})

it("duplicates a form from its menu", async () => {
  await openPage("/", "Alex")
  await pickFrom("More for How did it go?", "Duplicate")
  await waitFor(() => expect(valueOf("The form’s name")).toBe("How did it go? (copy)"))
})

it("copies a form’s link", async () => {
  await openPage("/", "Alex")
  await pickFrom("More for What’s broken?", "Copy its link")
  expect(await isShown("Link copied")).toBe(true)
  expect(await navigator.clipboard.readText()).toBe(
    "http://forms.harbor-repair.example.com.forms.localhost/whats-broken"
  )
})

it("closes a form with a message, and opens it again", async () => {
  await openPage("/", "Alex")
  await pickFrom("More for Volunteer on a Saturday", "Close the form")
  const dialog = await screen.findByRole("dialog", { name: /Close/ })
  await click(within(dialog).getByRole("button", { name: "Close the form" }))
  await waitFor(() => expect(rows()[1]).toContain("Closed"))
  await pickFrom("More for Volunteer on a Saturday", "Open it again")
  expect(await isShown("The form is open again")).toBe(true)
  await waitFor(() => expect(rows()[1]).toContain("Open"))
})

it("deletes a form once its name is typed", async () => {
  await openPage("/", "Nadia")
  await pickFrom("More for Volunteer on a Saturday", "Delete")
  const dialog = await screen.findByRole("dialog", { name: "Delete “Volunteer on a Saturday”" })
  expect(dialog.textContent).toContain("This deletes the form and its 12 answers, with their files, for good.")
  await type("Type the form’s name to delete it", "Volunteer")
  await click(within(dialog).getByRole("button", { name: "Delete the form" }))
  expect(await namesOf()).toContain("Volunteer on a Saturday")
  await type("Type the form’s name to delete it", "Volunteer on a Saturday")
  await click(within(dialog).getByRole("button", { name: "Delete the form" }))
  expect(await isShown("“Volunteer on a Saturday” is deleted")).toBe(true)
  expect(await namesOf()).not.toContain("Volunteer on a Saturday")
})

it("keeps deleting from members", async () => {
  await openPage("/", "Theo")
  await press("More for What’s broken?")
  await screen.findByRole("menuitem", { name: "Duplicate" })
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull()
  expect(screen.queryByRole("link", { name: "Domains" })).toBeNull()
})

it("says why a form can’t be duplicated", async () => {
  await openPage("/", "Alex")
  const { id } = await sampleForm("volunteer")
  await db.delete(form).where(eq(form.id, id))
  await pickFrom("More for Volunteer on a Saturday", "Duplicate")
  expect(await isShown("That form isn’t there anymore.")).toBe(true)
})

it("starts with templates when there’s no form yet", async () => {
  await db.delete(form)
  await openPage("/", "Alex")
  expect(await isShown("Ask your first question")).toBe(true)
  await press(/^Feedback/)
  await waitFor(() => expect(valueOf("The form’s name")).toBe("How did it go?"))
})

it("duplicates a form with its cover", async () => {
  await openPage("/", "Alex")
  const { id, draft } = await sampleForm("whats-broken")
  await pickFrom("More for What’s broken?", "Duplicate")
  const copy = await waitFor(async () => {
    const found = (await db.select().from(form)).find((row) => row.draft.name === "What’s broken? (copy)")
    expect(found?.draft.coverFileId).toBeTruthy()
    return found!
  })
  expect(copy.id).not.toBe(id)
  expect(copy.draft.coverFileId).not.toBe(draft.coverFileId)
  expect(copy.draft.questions.map(({ title }) => title)).toEqual(draft.questions.map(({ title }) => title))
})

it("says when a page doesn’t load, and tries again", async () => {
  await openPage("/people", "Alex")
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
  refuse("/_serverFn/", "Down for a moment.")
  await openAgain("/")
  await screen.findByRole("heading", { name: "This page didn’t load" })
  allow()
  await press("Try again")
  expect(await screen.findByRole("heading", { level: 1, name: "Forms" })).toBeTruthy()
  errors.mockRestore()
})
