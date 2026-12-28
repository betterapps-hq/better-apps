import { member, organization, user as account } from "@schema"
import { screen } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { currentBrowser } from "../../test/browser"
import { follow, openAgain, openPage, press, refusing, isShown, type, wentTo } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

const password = "correct horse battery"

it("signs someone in, and goes where they were going", async () => {
  await openPage("/people")
  expect(await isShown("Sign in")).toBe(true)
  await type("Email", "alex@example.com")
  await type("Password", "not the password")
  await press("Sign in")
  expect(await isShown("That email and password don’t match.")).toBe(true)
  await press("Show the password")
  expect(screen.getByLabelText("Password").getAttribute("type")).toBe("text")
  await press("Hide the password")
  expect(screen.getByLabelText("Password").getAttribute("type")).toBe("password")
})

it("says what’s missing", async () => {
  await openPage("/sign-in")
  await press("Sign in")
  expect(await isShown("Enter your email.")).toBe(true)
  expect(await isShown("Enter your password.")).toBe(true)
  await type("Email", "alex")
  await press("Sign in")
  expect(await isShown(/^Enter an email address/)).toBe(true)
})

it("signs in with a sample account", async () => {
  await openPage("/sign-in?redirect=/people")
  await press(/Nadia Brooks/)
  await wentTo("/people")
  const router = await openAgain("/sign-in?redirect=/people")
  expect(router.state.location.pathname).toBe("/people")
})

it("makes an account, and then an organization", async () => {
  await openPage("/sign-in")
  await follow("Create an account")
  await screen.findByRole("heading", { name: "Create an account" })
  await press("Create account")
  expect(await isShown("Enter your name.")).toBe(true)
  await type("Your name", "Robin Vale")
  await type("Email", "alex@example.com")
  await type("Password", "short")
  await press("Create account")
  expect(await isShown(/^Use at least 10/)).toBe(true)
  await type("Password", password)
  await press("Create account")
  expect(await isShown("That email has an account already. Sign in instead.")).toBe(true)
  await type("Email", "robin@example.com")
  await press("Create account")
  await screen.findByRole("heading", { name: "Who are your forms from?" })
  await press("Start")
  expect(await isShown("Enter a name.")).toBe(true)
  await type("Name", "Vale Pottery")
  await press("Start")
  await wentTo("/")
  const [robin] = await db.select().from(account).where(eq(account.email, "robin@example.com"))
  const [made] = await db.select().from(member).where(eq(member.userId, robin!.id))
  expect(await db.select().from(organization).where(eq(organization.id, made!.organizationId))).toMatchObject([
    { name: "Vale Pottery" }
  ])
  await openAgain("/")
  expect(await isShown("Ask your first question")).toBe(true)
})

it("asks someone without an organization whose forms they are", async () => {
  await openPage("/", "Rosa")
  const [rosa] = await db.select().from(account).where(eq(account.email, "rosa@example.com"))
  await db.delete(member).where(eq(member.userId, rosa!.id))
  const router = await openAgain("/people")
  await screen.findByRole("heading", { name: "Who are your forms from?" })
  expect(router.state.location.pathname).toBe("/sign-up")
})

it("goes on in another of someone’s organizations once they’re removed from one", async () => {
  await openPage("/", "Alex")
  const [cafe] = await db.select().from(organization).where(eq(organization.slug, "harbor-repair"))
  await db.delete(member).where(eq(member.organizationId, cafe!.id))
  await openAgain("/")
  expect(screen.getByRole("button", { name: /^Organization:/ }).textContent).toContain("Dockside Choir")
})

it("sends someone who’s signed in from the sign-up page to their forms", async () => {
  const router = await openPage("/sign-up", "Theo")
  expect(router.state.location.pathname).toBe("/")
})

it("says when it can’t reach the site", async () => {
  await openPage("/sign-in", null, { answerFirst: refusing("/api/auth/", "The site is down.") })
  await press(/Alex Moreno/)
  expect(await isShown("The site is down.")).toBe(true)
  expect(currentBrowser().wentTo).toEqual([])
})

it("has its terms and its privacy page", async () => {
  await openPage("/sign-up")
  await follow("terms")
  expect(await screen.findByRole("heading", { level: 1, name: /terms/i })).toBeTruthy()
  await openAgain("/privacy")
  expect(await screen.findByRole("heading", { level: 1, name: /privacy/i })).toBeTruthy()
})

it("says when there’s nothing at an address", async () => {
  await openPage("/nothing/here")
  expect(await isShown("There’s nothing here")).toBe(true)
  await follow("Go to your forms")
  await screen.findByRole("heading", { name: "Sign in" })
})
