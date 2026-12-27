// Signing in, and where that leads.
import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose, replace } from "../test/network"
import { labeled, load, openPage, press, type } from "../test/page"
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

    expect(await screen.findByRole("button", { name: "Account: Ada Lovelace Owner" })).toBeDefined()
  })

  it("says why it didn't work, and can be tried again", async () => {
    await openPage("/sign-in", null)
    await type("Email", "grace@example.com")
    await type("Password", "wrong-password")
    await press("Sign in")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password")
    const password = screen.getByLabelText(labeled("Password"))
    expect(password.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id)
    await waitFor(() => expect(document.activeElement).toBe(password))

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

  it("keeps a password out of the address when it's sent before the page is ready", async () => {
    await openPage("/sign-in", null)

    expect(screen.getByLabelText<HTMLInputElement>(labeled("Password")).form?.method).toBe("post")
  })

  it("says what's missing before it sends anything, and goes to the first of it", async () => {
    await openPage("/sign-in", null)
    const requests = hold("POST", /\/sign-in\/email$/)
    await press("Sign in")
    expect(await screen.findByText("Enter your email.")).toBeDefined()
    expect(screen.getByText("Enter your password.")).toBeDefined()
    const email = screen.getByLabelText(labeled("Email"))
    await waitFor(() => expect(document.activeElement).toBe(email))

    await type("Email", "grace")
    expect(screen.queryByText("Enter your email.")).toBeNull()
    await press("Sign in")
    expect(await screen.findByText("Enter an email address, such as alex@example.com.")).toBeDefined()
    expect(requests.count).toBe(0)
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

    expect(await screen.findByRole("button", { name: "Account: Ada Lovelace Owner" })).toBeDefined()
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

  it("says who can open an invoice, and shows it once they've signed in", async () => {
    const { address } = await shareInvoice("inv-1013", "organization")
    setVisitor(null)
    const response = await currentVisitor().send(address)
    await load(response.headers.get("location")!)
    expect(await screen.findByText("Only people in the invoice’s organization can open it.")).toBeDefined()
    await press(/^Sign in as Alan Turing/)

    expect(await screen.findByRole("heading", { level: 1, name: /INV-1013/ })).toBeDefined()
  })

  it("says nothing about invoices to someone who's on their way to another page", async () => {
    await openPage("/invoices", null)

    expect(await screen.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeDefined()
    expect(screen.queryByText(/^Only people in the invoice/)).toBeNull()
  })
})
