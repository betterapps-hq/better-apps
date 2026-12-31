import { invitation, member, user as account } from "@schema"
import { screen } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { currentBrowser } from "../../test/browser"
import { openAgain, openPage, press, refusing, isShown, type, wentTo } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

async function invited(email = "jules@example.com") {
  const [found] = await db.select().from(invitation)
  await db.update(invitation).set({ email }).where(eq(invitation.id, found!.id))
  return `/join/${found!.id}`
}

const membersNamed = (name: string) =>
  db.select().from(member).innerJoin(account, eq(account.id, member.userId)).where(eq(account.name, name))

it("makes an account and joins the team in one go", async () => {
  await openPage(await invited())
  await screen.findByRole("heading", { name: "Join Harbor Repair Café" })
  expect(await isShown("4 people, 5 forms")).toBe(true)
  await type("Your name", "Jules Marin")
  await type("Password", "correct horse battery")
  await press("Join the team")
  await wentTo("/")
  expect(await membersNamed("Jules Marin")).toHaveLength(1)
})

it("lets someone who’s signed in say yes", async () => {
  await db.delete(member).where(eq(member.role, "member"))
  await openPage(await invited("theo@example.com"), "Theo")
  expect(await isShown("You’re signed in as theo@example.com.")).toBe(true)
  await press("Join the team")
  await wentTo("/")
  expect(await membersNamed("Theo Lang")).toHaveLength(1)
})

it("lets someone who’s signed in say no", async () => {
  await db.delete(member).where(eq(member.role, "member"))
  await openPage(await invited("theo@example.com"), "Theo")
  await press("No, thanks")
  await wentTo("/")
  expect(await membersNamed("Theo Lang")).toHaveLength(0)
})

it("says why someone can’t join", async () => {
  await openPage(await invited("theo@example.com"), "Theo", {
    answerFirst: refusing("/api/auth/", "The team is full.")
  })
  await press("Join the team")
  expect(await isShown("The team is full.")).toBe(true)
  expect(currentBrowser().wentTo).toEqual([])
})

it("asks someone with another address to sign out first", async () => {
  await openPage(await invited(), "Nadia")
  expect(await isShown("This invitation is for jules@example.com, and you’re signed in as nadia@example.com.")).toBe(
    true
  )
  await press("Sign out and go on")
  await openAgain(await invited())
  await screen.findByLabelText("Your name")
})

it("says when an invitation doesn’t work anymore", async () => {
  await openPage("/join/nope")
  expect(await screen.findByRole("heading", { name: "This invitation doesn’t work anymore" })).toBeTruthy()
})
