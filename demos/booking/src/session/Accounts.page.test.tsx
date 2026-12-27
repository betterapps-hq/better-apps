import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { click, openPage, pickFrom, press, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio } from "../../test/studio"
import { currentVisit, allow, refuse } from "../../test/visit"
import { demoPassword } from "../demo/demoPeople"

stopTheClock()

const wentTo = async (path: string) => waitFor(() => expect(currentVisit().wentTo).toEqual([path]))

describe("signing in", () => {
  async function signIn(email: string, password: string) {
    await screen.findByLabelText(labelled("Email"))
    await type("Email", email)
    await type("Password", password)
    await press("Sign in")
  }

  it("leads back to the page someone came for", async () => {
    await openPage(await openStudio(), "/bookings?tab=past", null)
    await signIn("grace@example.com", demoPassword)
    await wentTo("/bookings?tab=past")
    expect(currentVisit().who).toBe("grace")
  })

  it("says why it was refused, and stays on the page", async () => {
    await openPage(await openStudio(), "/sign-in", null)
    await signIn("grace@example.com", "a wrong password")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password")
    expect(currentVisit()).toMatchObject({ who: null, wentTo: [] })
  })

  it("says what’s missing or wrong, starts there, and asks nobody else", async () => {
    await openPage(await openStudio(), "/sign-in", null)
    const email = await screen.findByLabelText<HTMLInputElement>(labelled("Email"))
    await press("Sign in")
    expect(await screen.findByText("Enter your email.")).toBeTruthy()
    expect(screen.getByText("Enter your password.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(email))

    await type("Email", "grace")
    await press("Sign in")
    expect(await screen.findByText("Enter an email address, such as alex@example.com.")).toBeTruthy()
    await type("Email", "grace@example.com")
    await waitFor(() => expect(email.getAttribute("aria-invalid")).toBeNull())
    expect(currentVisit().accountCalls).toEqual([])
  })

  it("never puts a password in the address, also when it’s sent before the page is ready", async () => {
    await openPage(await openStudio(), "/sign-in", null)
    const password = await screen.findByLabelText<HTMLInputElement>(labelled("Password"))
    expect(password.form?.method).toBe("post")
  })

  it("takes one click with a sample account, where the demo is on", async () => {
    await openPage(await openStudio(), "/sign-in", null, { isDemo: true })
    await press("Sign in as Alan Turing")
    await wentTo("/")
    expect(currentVisit().who).toBe("alan")
  })

  it("offers no sample accounts anywhere else", async () => {
    await openPage(await openStudio(), "/sign-in", null)
    await screen.findByLabelText(labelled("Email"))
    expect(screen.queryByText("Or try a demo account")).toBeNull()
  })

  it("is skipped by someone who’s signed in already", async () => {
    const router = await openPage(await openStudio(), "/sign-in?redirect=/links", "ada")
    await waitFor(() => expect(router.state.location.pathname).toBe("/links"))
  })
})

describe("signing up", () => {
  it("makes one account and its organization, also when the organization was refused at first", async () => {
    await openPage(await openStudio(), "/sign-up", null)
    await screen.findByLabelText(labelled("Your name"))
    await type("Your name", "Noor Khan")
    await type("Email", "noor@example.com")
    await type("Password", "a long password")
    await type("Organization name", "Café Mélodie")
    refuse("Try again in a moment.", ({ url }) => url.endsWith("/organization/create"))
    await press("Create account")
    expect(await screen.findByText("Try again in a moment.")).toBeTruthy()

    allow()
    await press("Create organization")

    await wentTo("/")
    expect(currentVisit().accountCalls).toEqual([
      ["/sign-up/email", { name: "Noor Khan", email: "noor@example.com", password: "a long password" }],
      ["/organization/create", { name: "Café Mélodie", slug: expect.stringMatching(/^cafe-melodie-[0-9a-f]{4}$/) }]
    ])
  })

  it("takes no short password", async () => {
    await openPage(await openStudio(), "/sign-up", null)
    await screen.findByLabelText(labelled("Your name"))
    await type("Your name", "Noor Khan")
    await type("Email", "noor@example.com")
    await type("Password", "short")
    await type("Organization name", "Café Mélodie")
    await press("Create account")
    expect(await screen.findByText("Use at least 8 characters.")).toBeTruthy()
    expect(currentVisit().accountCalls).toEqual([])
  })

  it("asks someone with an account only for their organization, whichever page they open", async () => {
    const router = await openPage(await openStudio(), "/bookings", "noor")
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-up"))
    expect(await screen.findByRole("heading", { name: "Name your organization" })).toBeTruthy()
    expect(screen.queryByLabelText(labelled("Password"))).toBeNull()
  })

  it("is skipped by someone who has an organization", async () => {
    const router = await openPage(await openStudio(), "/sign-up", "ada")
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
  })
})

describe("the account and organization menus", () => {
  it("sign out", async () => {
    await openPage(await openStudio(), "/links", "ada")
    await pickFrom(/^Account: Ada Lovelace/, "Sign out")
    await wentTo("/sign-in")
    expect(currentVisit().who).toBeNull()
  })

  it("keep someone signed in when signing out was refused, and say why", async () => {
    await openPage(await openStudio(), "/links", "ada")
    refuse("The accounts are down.", ({ url }) => url.endsWith("/sign-out"))
    await pickFrom(/^Account: Ada Lovelace/, "Sign out")
    expect(await screen.findByText("The accounts are down.")).toBeTruthy()
    expect(currentVisit().wentTo).toEqual([])
  })

  it("remember the appearance someone picks", async () => {
    await openPage(await openStudio(), "/links", "ada")
    await pickFrom(/^Account: Ada Lovelace/, "Dark")
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))
    expect(window.localStorage.getItem("better-booking-theme")).toContain("dark")
  })

  it("switch to another organization", async () => {
    await openPage(await openStudio(), "/links", "ada")
    await pickFrom(/^Organization: Hollis Street Music/, "Globex")
    await wentTo("/")
    expect(currentVisit().accountCalls).toEqual([["/organization/set-active", { organizationId: "globex" }]])
  })

  it("make another organization, also when its name has no letters", async () => {
    await openPage(await openStudio(), "/links", "ada")
    await pickFrom(/^Organization: Hollis Street Music/, "New organization")
    const dialog = await screen.findByRole("dialog", { name: "New organization" })
    await type("Name", "!!!")
    await click(within(dialog).getByRole("button", { name: "Create organization" }))
    await wentTo("/")
    expect(currentVisit().accountCalls).toEqual([
      ["/organization/create", { name: "!!!", slug: expect.stringMatching(/^organization-[0-9a-f]{4}$/) }]
    ])
  })
})
