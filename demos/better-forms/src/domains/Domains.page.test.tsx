import { btapDomainsDomain, form } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import {
  allow,
  click,
  follow,
  openAgain,
  openPage,
  pickFrom,
  press,
  refusing,
  isShown,
  type,
  wentTo,
  wordsIn
} from "../../test/page"
import { goTo, opening } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

const rows = () => [...document.querySelectorAll(".domain")].map((row) => wordsIn(row))
const connecting = async (name: string) =>
  waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /^Connect/ }).textContent).toBe(`Connect ${name}`))
const minutesAfter = (minutes: number) => new Date(opening.getTime() + minutes * 60_000)

/** Lets the checks happen that the server does by itself, a few minutes after each other. */
async function checkTwice() {
  for (const minutes of [2, 6, 15]) {
    await goTo(minutesAfter(minutes))
  }
}

it("shows the organization’s domains, the one in use first", async () => {
  await openPage("/domains", "Alex")
  await waitFor(() => expect(rows()).toHaveLength(2))
  expect(rows()[0]).toContain("forms.harbor-repair.example.comYour own. All 5 forms use it.Working")
  expect(rows()[1]).toContain("harbor-repair.btap.appFree with Better Forms. It keeps working too.Working")
})

it("adds a domain, and shows the records it needs", async () => {
  const router = await openPage("/domains", "Alex")
  await press("Add a domain")
  const dialog = await screen.findByRole("dialog", { name: "Add a domain" })
  await click(within(dialog).getByRole("button", { name: "Next" }))
  expect(await isShown("Enter your domain.")).toBe(true)
  await type("Domain", "not a domain")
  await click(within(dialog).getByRole("button", { name: "Next" }))
  await waitFor(() => expect(within(dialog).queryByRole("alert")).not.toBeNull())
  await type("Domain", "soon.example.com")
  await click(within(dialog).getByRole("button", { name: "Next" }))
  await connecting("soon.example.com")
  expect(router.state.location.pathname).toMatch(/^\/domains\/.+/)
  expect(await isShown(/add these two records/)).toBe(true)
  await press("Copy the CNAME record’s name")
  expect(await isShown(/copied/)).toBe(true)
  await press("Check again")
  await click(within(screen.getByRole("main")).getByRole("link", { name: "Domains" }))
  await waitFor(() => expect(rows()).toHaveLength(3))
  expect(rows().join()).toContain("It needs its DNS records first.")
})

it("removes a domain that isn’t in use", async () => {
  await openPage("/domains", "Alex")
  await press("Add a domain")
  await type("Domain", "soon.example.com")
  await press("Next")
  await connecting("soon.example.com")
  await openAgain("/domains")
  await press("Remove soon.example.com")
  await press("Remove it")
  await waitFor(() => expect(rows()).toHaveLength(2))
})

it("moves the forms to the free address when the domain in use is removed", async () => {
  await openPage("/domains", "Alex")
  await press("Remove forms.harbor-repair.example.com")
  await press("Remove it")
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(rows()[0]).toContain("Free with Better Forms. All 5 forms use it.")
})

it("goes back to the domains once a new one works", async () => {
  const router = await openPage("/domains", "Alex")
  await press("Add a domain")
  await type("Domain", "ask.example.com")
  await press("Next")
  await connecting("ask.example.com")
  await checkTwice()
  const made = (await db.select().from(btapDomainsDomain)).find(({ hostname }) => hostname.startsWith("ask."))
  expect(made?.status).toBe("active")
  await waitFor(() => expect(router.state.location.pathname).toBe("/domains"), { timeout: 14_000 })
  expect(await isShown("ask.example.com works. Your forms use it now.")).toBe(true)
  await waitFor(() => expect(rows().join("\n")).toMatch(/ask\.example\.com.*All 5 forms use it/))
})

it("goes to the domains when one isn’t there", async () => {
  const router = await openPage("/domains/nope", "Alex")
  await waitFor(() => expect(router.state.location.pathname).toBe("/domains"))
})

it("keeps domains from members", async () => {
  const router = await openPage("/domains", "Theo")
  expect(router.state.location.pathname).toBe("/")
})

it("says so when the domains don’t load, and tries again", async () => {
  await openPage("/domains", "Alex", { answerFirst: refusing("/api/apps/domains") })
  expect(await isShown("Your domains didn’t load.")).toBe(true)
  allow()
  await press("Try again")
  await waitFor(() => expect(rows()).toHaveLength(2))
})

it("says why a domain doesn’t work", async () => {
  await db
    .update(btapDomainsDomain)
    .set({ status: "failed", error: "Its records are gone. Add them again." })
    .where(eq(btapDomainsDomain.kind, "custom"))
  await openPage("/domains", "Alex")
  expect(await isShown("Its records are gone. Add them again.")).toBe(true)
  await follow(/^Connect it/)
  await screen.findByRole("heading", { name: /^Connect / })
  expect(await isShown("Its records are gone. Add them again.")).toBe(true)
})

it("says what an organization’s only domain is for", async () => {
  await openPage("/domains", "Alex")
  await pickFrom(/^Organization:/, /Dockside Choir/)
  await wentTo("/")
  await openAgain("/domains")
  await waitFor(() => expect(rows()[0]).toContain("Your form uses it."))
  await db.delete(form)
  await openAgain("/domains")
  await waitFor(() => expect(rows()[0]).toContain("Your forms will use it."))
})
