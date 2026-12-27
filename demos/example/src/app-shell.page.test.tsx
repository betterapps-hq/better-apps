// What's around every page: the sidebar, the account menu, and the pages for what's missing or went wrong.
import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { lose, replace } from "../test/network"
import { click, openPage, pick, press, textOf, write } from "../test/page"
import { answerApproval, askForApproval, visitorOf } from "../test/steps"
import { call, currentVisitor, joinAs, settle } from "../test/visitor"
import { identity } from "./better-apps.server"
import { demoPassword } from "./demo-users"

const post = async (path: string, body: object) =>
  currentVisitor().send(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })

/** The timeline's stop that a comment is on. */
const stopOf = async (text: string) => (await screen.findByText(text)).closest("li.stop")!

describe("the sidebar", () => {
  it("counts the invoices that wait on whoever is looking", async () => {
    const badge = async () => (await screen.findByText("waiting for you")).parentElement?.textContent
    await askForApproval("alan", "inv-1013")
    await openPage("/notes", "grace")
    expect(await badge()).toBe("1 waiting for you")

    await answerApproval("grace", "inv-1013", "approve")
    await openPage("/notes", "ada")
    expect(await badge()).toBe("2 waiting for you")
    await openPage("/notes", await joinAs("Mary"))
    await act(settle)
    expect(screen.queryByText("waiting for you")).toBeNull()
  })

  it("takes an invoice off the count once it's approved", async () => {
    await openPage("/invoices/inv-1014", "ada")
    expect(await screen.findByText("waiting for you")).toBeDefined()
    await press("Approve")

    await waitFor(() => expect(screen.queryByText("waiting for you")).toBeNull())
  })

  it("leads to each part of the app", async () => {
    await openPage("/", "ada")
    expect(await screen.findByRole("heading", { name: "Invoices" })).toBeDefined()
    await click(screen.getByRole("link", { name: "Notes" }))
    expect(await screen.findByRole("heading", { name: "Notes" })).toBeDefined()
    await click(screen.getByRole("link", { name: "Domains" }))
    expect(await screen.findByRole("heading", { name: "Domains" })).toBeDefined()
    expect(window.location.pathname).toBe("/settings/domains")
  })

  it.each([
    ["ada", "Ada Lovelace", "Workspace owner"],
    ["grace", "Grace Hopper", "Accountant"],
    ["alan", "Alan Turing", "Sales"]
  ] as const)("says who %s is", async (who, name, role) => {
    await openPage("/notes", who)

    expect(await screen.findByRole("button", { name: `Account: ${name} ${role}` })).toBeDefined()
  })

  it("isn't there for a visitor, who gets a way to sign in and come back", async () => {
    await openPage("/invoices/inv-1013", await visitorOf("inv-1013", "view"))

    expect(screen.queryByRole("link", { name: "Notes" })).toBeNull()
    const header = within(screen.getByText("Better Invoices").closest("header")!)
    expect(header.getByRole("button", { name: "Sign in" }).getAttribute("href")).toBe(
      "/sign-in?redirect=%2Finvoices%2Finv-1013"
    )
  })
})

describe("the account menu", () => {
  it("changes the appearance, and keeps it for the next visit", async () => {
    await openPage("/notes", "ada")
    await pick("Account: Ada Lovelace Workspace owner", "Dark", "menuitemradio")
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))

    await openPage("/invoices", "ada")
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))
    await press("Account: Ada Lovelace Workspace owner")
    expect((await screen.findByRole("menuitemradio", { name: "Dark" })).getAttribute("aria-checked")).toBe("true")
    await click(screen.getByRole("menuitemradio", { name: "Light" }))
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false))
  })

  it("signs out, and leaves nothing of the page behind", async () => {
    await openPage("/notes", "ada")
    await pick("Account: Ada Lovelace Workspace owner", "Sign out")

    expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
    expect(window.location.search).toBe("?redirect=%2Fnotes")
    expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull()
  })

  it("stays on an invoice that a link shares after signing out", async () => {
    const visitor = await visitorOf("inv-1013", "view")
    await openPage("/invoices/inv-1013", visitor)
    await post("/api/auth/sign-in/email", { email: "ada@example.com", password: demoPassword })
    await openPage("/invoices/inv-1013", visitor)
    await pick("Account: Ada Lovelace Workspace owner", "Sign out")

    await waitFor(() => expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull())
    expect(await screen.findByText("Bluebird Coffee Roasters", { selector: ".sheet-parties p" })).toBeDefined()
  })

  it.each([
    ["there's no connection", () => void lose("POST", /\/sign-out$/)],
    ["the server is down", () => replace("POST", /\/sign-out$/, () => new Response("", { status: 502 }))]
  ])("says that signing out didn't work when %s, and stays", async (_, fail) => {
    await openPage("/notes", "ada")
    fail()
    await pick("Account: Ada Lovelace Workspace owner", "Sign out")

    expect(await screen.findByText("Sign-out failed")).toBeDefined()
    expect(screen.getByRole("heading", { name: "Notes" })).toBeDefined()
  })
})

describe("when there's nothing to show", () => {
  it("says that a page isn't there, and leads back", async () => {
    await openPage("/nowhere", "ada")
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined()
    await click(screen.getByRole("button", { name: "Go to invoices" }))

    expect(await screen.findByRole("heading", { name: "Invoices" })).toBeDefined()
  })

  it("says that something went wrong, and tries again", async () => {
    await call("ada", "POST /notes", { text: "Call the printer" })
    const fault = vi.spyOn(identity, "getUsers").mockRejectedValue(new Error("The disk is full."))
    await openPage("/notes", "ada")
    expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeDefined()
    expect(screen.getByText("The disk is full.")).toBeDefined()
    fault.mockRestore()
    await press("Try again")

    expect(await screen.findByRole("heading", { name: "Notes" })).toBeDefined()
  })
})

it("becomes someone else's page when they've signed in in another tab", async () => {
  await openPage("/invoices/inv-1012", "alan")
  await screen.findByText("Sent along with the design system handoff.")
  await post("/api/auth/sign-in/email", { email: "grace@example.com", password: demoPassword })
  await write("Comment on the invoice", "Paid by phone")
  await press("Comment")
  expect(await screen.findByText("You'd write as someone else now. Load the comments again to see who.")).toBeDefined()
  await press("Load comments again")

  expect(await screen.findByRole("button", { name: "Account: Grace Hopper Accountant" })).toBeDefined()
  // Their own comments are theirs to change now, and the one Alan wrote wasn't posted under their name.
  expect(textOf(await stopOf("Sent along with the design system handoff."))).toContain("You commented")
  const { body } = await call("ada", "GET /comments/threads?subjectType=invoice&subjectId=inv-1012")
  expect(body.threads).toHaveLength(1)
})
