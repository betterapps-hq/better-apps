import { form, member, organization, user as account } from "@schema"
import { screen, within } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { db, eq, ne } from "void/db"
import { follow, openAgain, openPage, press, refuse, isShown, type, wentTo } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

const cafe = async () => (await db.select().from(organization).where(eq(organization.slug, "harbor-repair")))[0]

it("changes what an organization is called, and how people reach it", async () => {
  await openPage("/settings", "Alex")
  await type("Name", "")
  await type("Where people can write to you", "hello")
  await type("Your privacy page", "not a page")
  await press("Save changes")
  expect(await isShown("Enter a name.")).toBe(true)
  await type("Name", "Harbor Fixers")
  await within(screen.getByRole("complementary")).findAllByText("Harbor Fixers")
  await type("Where people can write to you", "fix@example.com")
  await type("Your privacy page", "fixers.example.com/privacy")
  await press("Save changes")
  expect(await isShown("Saved")).toBe(true)
  expect(await cafe()).toMatchObject({ name: "Harbor Fixers" })
  await openAgain("/")
  expect(screen.getByRole("button", { name: /^Organization:/ }).textContent).toContain("Harbor Fixers")
})

it("says why it isn’t saved", async () => {
  await openPage("/settings", "Alex")
  await type("Name", "Harbor Fixers")
  refuse("/_serverFn/", "The site is having a nap.")
  await press("Save changes")
  expect(await isShown("The site is having a nap.")).toBe(true)
})

it("leads to the logo and color", async () => {
  await openPage("/settings", "Nadia")
  expect(screen.queryByRole("heading", { name: /^Delete / })).toBeNull()
  await follow("Change them")
  await screen.findByRole("heading", { name: "Your brand" })
})

it("deletes an organization once its name is typed", async () => {
  await openPage("/settings", "Alex")
  await press("Delete")
  expect(await isShown(/^Its 5 forms, and every answer and photo, will be gone for good/)).toBe(true)
  const button = await screen.findByRole("button", { name: "Delete the organization" })
  expect(button).toHaveProperty("disabled", true)
  await press("Keep it")
  await press("Delete")
  await type("Type the organization’s name to delete it", "harbor repair café")
  await press("Delete the organization")
  await wentTo("/")
  expect(await cafe()).toBeUndefined()
})

it("says what goes with an organization that has no forms", async () => {
  await db.delete(form)
  await openPage("/settings", "Alex")
  expect(await isShown("Its people lose access.")).toBe(true)
  await press("Delete")
  expect(await isShown(/^It has no forms yet\. Once it’s gone, all \d+ people lose access\.$/)).toBe(true)
})

it("says who loses access when it’s only one person, or two", async () => {
  await db.delete(member).where(ne(member.role, "owner"))
  await openPage("/settings", "Alex")
  await press("Delete")
  expect(await isShown(/and you lose access\.$/)).toBe(true)
  const [owner] = await db.select().from(member).limit(1)
  const [theo] = await db.select().from(account).where(eq(account.email, "theo@example.com"))
  await db.insert(member).values({ ...owner!, id: crypto.randomUUID(), userId: theo!.id, role: "member" })
  await openAgain("/settings")
  await press("Delete")
  expect(await isShown(/and both people lose access\.$/)).toBe(true)
})
