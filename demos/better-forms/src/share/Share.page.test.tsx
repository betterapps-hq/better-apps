import { form, btapShortLinksLink } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { letPagesDraw } from "../../test/drawing"
import { click, openPage, pickFrom, press, isShown, type, valueOf, wordsIn } from "../../test/page"
import { sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { closeForm } from "../server/forms.server"

startWithSamples()

async function share(
  slug: Parameters<typeof sampleForm>[0],
  { who = "Alex", isPhone = false }: { who?: "Alex" | "Theo"; isPhone?: boolean } = {}
) {
  const { id } = await sampleForm(slug)
  const router = await openPage(`/forms/${id}/share`, who, { isPhone })
  await screen.findByRole("heading", { level: 1 })
  return { id, router }
}

const rowOf = async (name: string) => {
  const button = await screen.findByRole("button", { name: `Show the poster for “${name}”` })
  return button.closest("tr")!
}
const formNow = async (id: string) => (await db.select().from(form).where(eq(form.id, id)))[0]!
const poster = () => screen.getByRole("complementary")

it("shows where a form is, and what each short link brought", async () => {
  await share("whats-broken")
  expect(await isShown("Your form’s address")).toBe(true)
  expect(wordsIn(await rowOf("Library poster"))).toMatch(/Library poster.*btap\.app\/s\/library.*Copy\d+\d+/)
  await press("Copy btap.app/s/library")
  expect(await isShown("Link copied")).toBe(true)
  await press("Copy forms.harbor-repair.example.com/whats-broken")
  expect(await isShown("Address copied")).toBe(true)
  expect(await navigator.clipboard.readText()).toContain("forms.harbor-repair.example.com")
})

it("makes a short link, and shows its poster", async () => {
  await share("whats-broken")
  await press("New link")
  await press("Make the link")
  expect(await isShown("Say where you’ll share it, such as a newsletter.")).toBe(true)
  await type("Where will you share it?", "Corner shop")
  await waitFor(() => expect(valueOf("Ending")).toBe("corner-shop"))
  expect(await isShown("Nobody else has this one.")).toBe(true)
  await type("Ending", "library")
  expect(await isShown("Someone has that one. Try another.")).toBe(true)
  await type("Ending", "a b")
  await press("Make the link")
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(/letters/i))
  await type("Ending", "shop")
  expect(await isShown("Nobody else has this one.")).toBe(true)
  await press("Make the link")
  expect(await isShown("Your link is ready")).toBe(true)
  expect(wordsIn(await rowOf("Corner shop"))).toContain("Ready")
  expect(within(poster()).getByRole("heading", { name: "Corner shop" })).toBeTruthy()
  expect(await db.select().from(btapShortLinksLink).where(eq(btapShortLinksLink.code, "shop"))).toHaveLength(1)
})

it("renames a short link, turns it off, and on again", async () => {
  await share("whats-broken")
  await pickFrom("More for “Library poster”", "Rename")
  await type("Name", "")
  await press("Save")
  expect(await isShown("Give the link a name.")).toBe(true)
  await type("Name", "Library window")
  await press("Save")
  expect(await isShown("The link has a new name")).toBe(true)
  await pickFrom("More for “Library window”", "Turn off")
  await press("Keep it on")
  await pickFrom("More for “Library window”", "Turn off")
  await press("Turn it off")
  await press("Turn on “Library window”")
  await screen.findByRole("button", { name: "Copy btap.app/s/library" })
  await pickFrom("More for “Library window”", "Show its poster")
})

it("changes the words on a poster, prints it, and saves its code", async () => {
  const print = vi.fn<() => void>()
  Object.assign(window, { print })
  letPagesDraw()
  await share("whats-broken")
  await press("Show the poster for “Library poster”")
  await press("Change the words on the poster")
  await type("Title", "")
  await press("Save")
  expect(await isShown("Give the poster a title.")).toBe(true)
  await type("Title", "Bring it to the library")
  await type("Beside the QR code", "Scan me")
  await press("Save")
  expect(await isShown("The poster has its own words")).toBe(true)
  await within(poster()).findByText("Bring it to the library")
  await press("Change the words on the poster")
  await press("Use the form’s words")
  expect(await isShown("The poster has the form’s words again")).toBe(true)
  await waitFor(() => expect(within(poster()).queryByText("Bring it to the library")).toBeNull())
  await press("Print the poster")
  expect(print).toHaveBeenCalled()
  await press("Download the QR code")
  expect(await isShown("The QR code is in your downloads")).toBe(true)
})

it("closes a form with its own words, and opens it again", async () => {
  const { id } = await share("whats-broken")
  await click(screen.getByRole("switch", { name: "Taking answers" }))
  await press("Keep it open")
  await click(screen.getByRole("switch", { name: "Taking answers" }))
  await type("What people see", "")
  await press("Close the form")
  expect(await isShown("Say something, so people know what’s going on.")).toBe(true)
  await type("What people see", "We’re full. See you in February!")
  await press("Close the form")
  expect(await isShown("The form is closed")).toBe(true)
  expect(await formNow(id)).toMatchObject({ status: "closed", closedWords: "We’re full. See you in February!" })
  await press("Change the words on the closed form")
  await type("The words on the closed form", "We’re full. See you in March!")
  await press("Save")
  expect(await isShown(/See you in March!/)).toBe(true)
  await click(screen.getByRole("switch", { name: "Not taking answers" }))
  expect(await isShown("The form is open again")).toBe(true)
  expect((await formNow(id)).status).toBe("open")
})

it("shows by itself that a teammate closed the form", async () => {
  const { id } = await share("volunteer")
  const { orgId } = await formNow(id)
  await closeForm({ userId: "nadia", orgId, roles: ["admin"] }, id, "We have everyone we need.")
  expect(await screen.findByText(/People see “We have everyone we need.”$/, {}, { timeout: 12_000 })).toBeTruthy()
  expect(screen.getByRole("switch", { name: "Not taking answers" })).toBeTruthy()
})

it("changes a form’s address and the domain", async () => {
  const { id } = await share("whats-broken")
  await press("Change the address")
  await type("After the slash", "Not OK!")
  await press("Save")
  await waitFor(() => expect(screen.getByLabelText("After the slash").getAttribute("aria-invalid")).toBe("true"))
  await type("After the slash", "volunteer")
  await press("Save")
  await screen.findByRole("alert")
  await type("After the slash", "repairs")
  await click(screen.getByRole("radio", { name: "harbor-repair.btap.app" }))
  expect(await isShown(/^All your forms move to this domain/)).toBe(true)
  await press("Save")
  expect(await isShown("The address is changed")).toBe(true)
  await screen.findByRole("button", { name: "Copy harbor-repair.btap.app/repairs" })
  expect((await formNow(id)).slug).toBe("repairs")
})

it("only lets members change the end of the address", async () => {
  await share("whats-broken", { who: "Theo" })
  await press("Change the address")
  await screen.findByLabelText("After the slash")
  expect(screen.queryByRole("radio")).toBeNull()
  expect(screen.queryByRole("link", { name: "Add a domain" })).toBeNull()
  await press("Cancel")
})

it("has nothing to share before a form is published", async () => {
  await share("borrow-a-tool")
  expect(await isShown("Nothing to share yet")).toBe(true)
})

it("says so when the short links don’t load", async () => {
  const { id } = await sampleForm("whats-broken")
  let isDown = true
  await openPage(`/forms/${id}/share`, "Alex", {
    answerFirst: ({ url }) =>
      isDown && url.includes("/api/apps/short-links") ? Response.json({}, { status: 500 }) : undefined
  })
  expect(await isShown("Your short links didn’t load.")).toBe(true)
  isDown = false
  await press("Try again")
  await rowOf("Library poster")
})

it("has everything about a link in its sheet on a phone", async () => {
  const print = vi.fn<() => void>()
  Object.assign(window, { print })
  const send = vi.fn<Navigator["share"]>(async () => undefined)
  Object.assign(navigator, { share: send })
  await share("whats-broken", { isPhone: true })
  await press("Send the link")
  expect(send).toHaveBeenCalled()
  await press("Show the code")
  expect(await isShown("Point your camera here")).toBe(true)
  await press("Close")
  await press(/^Library poster/)
  const sheet = await screen.findByRole("dialog", { name: "Library poster" })
  await within(sheet).findByText(/times opened/)
  await press("Copy")
  await press("Send the link")
  await press("Show its code")
  expect(await isShown("Point your camera here")).toBe(true)
  await press("Close")
  await press(/^Library poster/)
  await press("Print its poster")
  expect(print).toHaveBeenCalled()
  await press(/^Library poster/)
  await press("Rename")
  await press("Cancel")
  await press(/^Library poster/)
  await press("Turn off")
  await press("Turn it off")
  expect(await isShown("“Library poster” is off")).toBe(true)
  await press(/^Library poster/)
  await press("Turn on")
  expect(await isShown("“Library poster” is on again")).toBe(true)
  Reflect.deleteProperty(navigator, "share")
})
