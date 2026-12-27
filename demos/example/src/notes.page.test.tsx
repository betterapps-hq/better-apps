// The Notes page, as the people who write on it.
import { screen, waitFor, within } from "@testing-library/react"
import { eq } from "drizzle-orm"
import { expect, it } from "vite-plus/test"
import { hold, lose, replace } from "../test/network"
import { joinStudioAs } from "../test/organizations"
import { itemsIn, labeled, openPage, press, type } from "../test/page"
import { call } from "../test/visitor"
import { db } from "../test/workspace"
import { user } from "./db/auth-schema"

const notes = async () =>
  itemsIn(
    (await screen.findByText("The 20 newest, from everyone in your organization."))
      .closest('[data-slot="card"]')!
      .querySelector("ul")!
  )

it("adds a note to the top of everyone's list, and empties the field", async () => {
  await call("grace", "POST /notes", { text: "Close October" })
  await openPage("/notes", "alan")
  await type("New note", "Call the printer")
  await press("Add note")

  await waitFor(async () =>
    expect((await notes()).toSorted()).toEqual([
      "Alan TuringCall the printerNov 6, 2026, 12:00 PM UTC",
      "Grace HopperClose OctoberNov 6, 2026, 12:00 PM UTC"
    ])
  )
  expect(screen.getByLabelText<HTMLTextAreaElement>(labeled("New note")).value).toBe("")
})

it("keeps a note whose author has left", async () => {
  await call(await joinStudioAs("Kim"), "POST /notes", { text: "Close October" })
  await db.delete(user).where(eq(user.email, "kim@example.com"))
  await openPage("/notes", "alan")

  expect(await notes()).toEqual(["Unknown authorClose OctoberNov 6, 2026, 12:00 PM UTC"])
})

it("says why a note can't be added, and keeps what was written", async () => {
  await openPage("/notes", "alan")
  expect(await screen.findByText("No notes yet. Add the first one above.")).toBeDefined()
  await type("New note", "   ")
  await press("Add note")
  const reason = await screen.findByText("Write a note first.")
  expect(screen.getByLabelText(labeled("New note")).getAttribute("aria-describedby")).toBe(reason.id)

  const connection = lose("POST", /\/notes$/)
  await type("New note", "Call the printer")
  await press("Add note")
  expect(await screen.findByText("The note couldn't be added. Check your connection and try again.")).toBeDefined()
  expect(screen.getByLabelText<HTMLTextAreaElement>(labeled("New note")).value).toBe("Call the printer")
  connection.mend()

  // A server that's down answers with a page of its own.
  replace("POST", /\/notes$/, () => new Response("<h1>Bad gateway</h1>", { status: 502 }))
  await press("Add note")
  expect(await screen.findByText("The note couldn't be added.")).toBeDefined()
})

it("adds one note, however often the button is pressed", async () => {
  await openPage("/notes", "alan")
  const requests = hold("POST", /\/notes$/)
  await type("New note", "Call the printer")
  await press("Add note")
  await press("Adding note")
  requests.letGo()

  await waitFor(async () => expect(await notes()).toHaveLength(1))
  expect(requests.count).toBe(1)
})

it("is only for people who sign in", async () => {
  await openPage("/notes", null)

  expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
  expect(within(document.body).queryByRole("heading", { name: "Notes" })).toBeNull()
})
