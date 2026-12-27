// Signing in, and where that leads.
import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose, replace } from "../test/network"
import { load, openPage, press, type } from "../test/page"
import { shareInvoice } from "../test/steps"
import { currentVisitor, setVisitor } from "../test/visitor"
import { demoPassword } from "./demo-users"
import { Route } from "./routes/sign-in"

const path = () => `${window.location.pathname}${window.location.search}`

describe("signing in", () => {
  it("leads to the invoices, with an email address and password", async () => {
    await openPage("/sign-in", null)
    await type("Email", "grace@example.com")
    await type("Password", demoPassword)
    await press("Sign in")

    expect(await screen.findByRole("heading", { name: "Invoices" })).toBeDefined()
    expect(path()).toBe("/invoices")
    expect(screen.getByRole("button", { name: "Account: Grace Hopper Accountant" })).toBeDefined()
  })

  it("takes one press as one of the sample people", async () => {
    await openPage("/sign-in", null)
    await press(/^Sign in as Ada Lovelace/)

    expect(await screen.findByRole("button", { name: "Account: Ada Lovelace Workspace owner" })).toBeDefined()
  })

  it("says why it didn't work, and can be tried again", async () => {
    await openPage("/sign-in", null)
    await type("Email", "grace@example.com")
    await type("Password", "wrong-password")
    await press("Sign in")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password")
    expect(screen.getByLabelText("Password").getAttribute("aria-describedby")).toBe("sign-in-error")

    const connection = lose("POST", /\/sign-in\/email$/)
    await press("Sign in")
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "You couldn’t be signed in. Check your connection and try again."
      )
    )
    connection.mend()
    await type("Password", demoPassword)
    await press("Sign in")
    expect(await screen.findByRole("button", { name: "Account: Grace Hopper Accountant" })).toBeDefined()
  })

  it("has something to say when the server doesn't", async () => {
    await openPage("/sign-in", null)
    replace("POST", /\/sign-in\/email$/, () => new Response("<h1>Bad gateway</h1>", { status: 502 }))
    await press(/^Sign in as Ada Lovelace/)

    expect((await screen.findByRole("alert")).textContent).toBe("You couldn’t be signed in.")
  })

  it("signs in one person at a time", async () => {
    await openPage("/sign-in", null)
    const requests = hold("POST", /\/sign-in\/email$/)
    await press(/^Sign in as Ada Lovelace/)
    await press(/^Sign in as Grace Hopper/)
    requests.letGo()

    expect(await screen.findByRole("button", { name: "Account: Ada Lovelace Workspace owner" })).toBeDefined()
    expect(requests.count).toBe(1)
  })
})

describe("where signing in leads", () => {
  it("goes back to the page that asked for it, with its filters", async () => {
    await openPage("/invoices?status=overdue", null)
    expect(path()).toBe("/sign-in?redirect=%2Finvoices%3Fstatus%3Doverdue")
    await press(/^Sign in as Grace Hopper/)

    await waitFor(() => expect(path()).toBe("/invoices?status=overdue"))
  })

  it.each(["//evil.example", "/\\evil.example", "/.//evil.example", "https://evil.example", "/sign-in", "//["])(
    "goes to the invoices instead of %s",
    async (address) => {
      await openPage(`/sign-in?redirect=${encodeURIComponent(address)}`, "grace")

      expect(await screen.findByRole("heading", { name: "Invoices" })).toBeDefined()
      expect(window.location.host).toBe("better-invoices.localhost")
      expect(path()).toBe("/invoices")
    }
  )

  it.each(["//evil.example", "/.//evil.example"])(
    "stays on this site for someone who signs in at %s",
    async (address) => {
      await openPage(`/sign-in?redirect=${encodeURIComponent(address)}`, null)
      const leave = vi.spyOn(window.location, "assign")
      await press(/^Sign in as Grace Hopper/)

      expect(await screen.findByRole("heading", { name: "Invoices" })).toBeDefined()
      expect(leave.mock.calls).toEqual([["/invoices"]])
    }
  )

  it.each([
    ["/invoices?view=paid#top", "/invoices?view=paid#top"],
    ["/.//evil.example", undefined],
    ["/sign-in?redirect=/notes", undefined],
    ["notes", undefined],
    [["/notes"], undefined]
  ])("reads %j in its own address as %j", (redirect, read) => {
    const validate = Route.options.validateSearch as (search: Record<string, unknown>) => { redirect?: string }

    expect(validate({ redirect })).toEqual({ redirect: read })
  })

  it("goes straight on for someone who's signed in", async () => {
    await openPage("/sign-in?redirect=/notes", "grace")

    expect(await screen.findByRole("heading", { name: "Notes" })).toBeDefined()
  })

  it("says that an invoice was shared, and shows it once they've signed in", async () => {
    const { address } = await shareInvoice("inv-1013", "sign-in")
    setVisitor(null)
    const response = await currentVisitor().send(address)
    await load(response.headers.get("location")!)
    expect(await screen.findByText("Someone shared an invoice with you. Sign in to see it.")).toBeDefined()
    await press(/^Sign in as Alan Turing/)

    expect(await screen.findByRole("heading", { level: 1, name: /INV-1013/ })).toBeDefined()
  })

  it("doesn't say so to someone who guessed an invoice's address", async () => {
    await openPage("/invoices/inv-1013", null)

    expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
    expect(screen.queryByText(/^Someone shared an invoice/)).toBeNull()
  })
})
