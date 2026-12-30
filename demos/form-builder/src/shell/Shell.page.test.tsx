import { btapDomainsDomain, member, organization, user as account } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { currentBrowser } from "../../test/browser"
import { addFiles, photo } from "../../test/files"
import { click, openAgain, openPage, pickFrom, press, refusing, isShown, type, valueOf, wentTo } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"
import { readBrand } from "../server/brand.server"

startWithSamples()

it("switches to another organization", async () => {
  await openPage("/", "Alex")
  await pickFrom(/^Organization:/, /Dockside Choir/)
  await wentTo("/")
  await openAgain("/")
  expect(screen.getByRole("button", { name: /^Organization:/ }).textContent).toContain("Dockside Choir")
})

it("stays when its own organization is picked", async () => {
  await openPage("/", "Alex")
  await pickFrom(/^Organization:/, /Harbor Repair Café/)
  expect(currentBrowser().wentTo).toEqual([])
})

it("makes another organization with a free address and a logo", async () => {
  await openPage("/", "Theo")
  await pickFrom(/^Organization:/, "New organization")
  await screen.findByRole("dialog", { name: "New organization" })
  await type("Name", "Garden Club")
  expect(valueOf("Free address for its forms")).toBe("garden-club")
  expect(await isShown("It’s free to take. You can use your own domain later.")).toBe(true)
  await addFiles("Add your logo", photo("flower.png"))
  await press("Create it")
  await wentTo("/")
  const [made] = await db.select().from(organization).where(eq(organization.name, "Garden Club"))
  expect(await db.select().from(member).where(eq(member.organizationId, made!.id))).toMatchObject([{ role: "owner" }])
  expect(await db.select().from(btapDomainsDomain).where(eq(btapDomainsDomain.orgId, made!.id))).toMatchObject([
    { hostname: expect.stringContaining("garden-club") }
  ])
  expect((await readBrand(made!.id)).logoName).toBe("flower.png")
})

it("refuses a free address someone has", async () => {
  await openPage("/", "Theo")
  await pickFrom(/^Organization:/, "New organization")
  await type("Name", "Repairs")
  await type("Free address for its forms", "harbor-repair")
  expect(await isShown("Someone has that one. Try another.")).toBe(true)
  await type("Free address for its forms", "a b")
  await press("Create it")
  expect(await isShown("Use letters, numbers and single dashes.")).toBe(true)
  await press("Cancel")
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New organization" })).toBeNull())
})

it("signs out", async () => {
  await openPage("/", "Alex")
  await pickFrom(/^Your account/, "Sign out")
  await wentTo("/sign-in")
  expect(currentBrowser().cookies.has("better-auth.session_token")).toBe(false)
})

it("changes how the app looks, and keeps the menu open", async () => {
  await openPage("/", "Alex")
  await pickFrom(/^Your account/, "Dark")
  await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))
  await click(screen.getByRole("menuitemradio", { name: "Light" }))
  await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false))
})

it("changes someone’s name and password", async () => {
  await openPage("/", "Theo")
  await pickFrom(/^Your account/, "Name and password")
  const dialog = await screen.findByRole("dialog", { name: "Name and password" })
  await type("Name", "Theo Long")
  await click(within(dialog).getByRole("button", { name: "Choose a new password" }))
  await type("Your password now", "not this one")
  await type("New password", "short")
  await click(within(dialog).getByRole("button", { name: "Save" }))
  expect(await isShown(/at least 10 characters/i)).toBe(true)
  await type("New password", "a much longer one")
  await click(within(dialog).getByRole("button", { name: "Save" }))
  expect(await isShown("That isn’t your password now.")).toBe(true)
  await click(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(await db.select().from(account).where(eq(account.name, "Theo Long"))).toEqual([])
})

it("saves a new name", async () => {
  await openPage("/", "Theo")
  await pickFrom(/^Your account/, "Name and password")
  const dialog = await screen.findByRole("dialog", { name: "Name and password" })
  await type("Name", "Theo Long")
  await click(within(dialog).getByRole("button", { name: "Save" }))
  expect(await isShown("Saved")).toBe(true)
  await screen.findByRole("button", { name: "Your account, Theo Long" })
})

it("says why someone can’t sign out or switch", async () => {
  await openPage("/", "Alex", { answerFirst: refusing("/api/auth/") })
  await pickFrom(/^Your account/, "Sign out")
  expect(await isShown("Something went wrong. Try again.")).toBe(true)
  await pickFrom(/^Organization:/, /Dockside Choir/)
  expect(await isShown("Something went wrong. Try again.")).toBe(true)
  expect(currentBrowser().wentTo).toEqual([])
})
