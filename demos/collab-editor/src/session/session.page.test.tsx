// Coming in: signing in and up, and choosing a new password.
import { act, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { Browser } from "../../test/browser"
import { password } from "../../test/openDay"
import { fill, follow, openPage, press } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { emails } from "../../test/site"
import { user } from "../../test/user"
import { network } from "../../test/workers/sockets"
import { getSpace } from "../spaces/spaces.functions"

const day = setUpOpenDay()

/** The name of whoever a browser is signed in as, in the space they have open. */
const nameIn = async (browser: Browser) => {
  const answer = await browser.ask(() => getSpace())
  return answer.state === "in" ? answer.space.viewer.name : answer.state
}

describe("signing in", () => {
  it("goes to the space, with a full load so nothing of a visitor's stays", async () => {
    const { browser, wentTo } = await openPage("/sign-in")

    await fill("Email", "grace@example.com")
    await fill("Password", password)
    await press("Sign in")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await nameIn(browser)).toBe("Grace Hopper")
  })

  it("says so when the password is wrong, and takes another try", async () => {
    const { browser, wentTo } = await openPage("/sign-in")
    vi.spyOn(console, "warn").mockImplementation(() => undefined)

    await fill("Email", "grace@example.com")
    await fill("Password", "not this one")
    await press("Sign in")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password")
    expect(wentTo).toEqual([])

    await fill("Password", password)
    await press("Sign in")
    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(await nameIn(browser)).toBe("Grace Hopper")
  })

  it("says what's missing, and goes to the first field that is", async () => {
    const { wentTo } = await openPage("/sign-in")
    const email = screen.getByRole("textbox", { name: "Email" })

    await press("Sign in")
    expect(await screen.findByText("Enter your email.")).toBeDefined()
    expect(screen.getByText("Enter your password.")).toBeDefined()
    await waitFor(() => expect(document.activeElement).toBe(email))

    await fill("Email", "grace")
    await press("Sign in")
    expect(await screen.findByText("Enter an email address, such as alex@example.com.")).toBeDefined()
    await fill("Email", "grace@example.com")
    await waitFor(() => expect(email.getAttribute("aria-invalid")).toBeNull())
    expect(wentTo).toEqual([])
  })

  it("says to check the connection when there is none", async () => {
    await openPage("/sign-in")
    network.pullTheCable()

    await fill("Email", "grace@example.com")
    await fill("Password", password)
    await press("Sign in")

    expect((await screen.findByRole("alert")).textContent).toBe(
      "That didn’t go through. Check your connection and try again."
    )
  })

  it("offers the sample accounts, which come in with one press", async () => {
    // The sample accounts have a password of their own, and Ada's here is another.
    const { browser } = await openPage("/sign-in")
    vi.spyOn(console, "warn").mockImplementation(() => undefined)

    const accounts = screen.getByRole("region", { name: "Or come in as" })
    expect([...accounts.querySelectorAll("button")].map((button) => button.textContent.slice(2))).toEqual([
      "Ada Lovelace",
      "Grace Hopper",
      "Alan Turing",
      "Katherine Johnson"
    ])
    await press("Ada Lovelace")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password")
    expect(await nameIn(browser)).toBe("signed-out")
  })

  it("signs in one way at a time", async () => {
    const { wentTo } = await openPage("/sign-in")
    await fill("Email", "grace@example.com")
    await fill("Password", password)
    const answer = Promise.withResolvers<Response>()
    const requests = vi.spyOn(globalThis, "fetch").mockReturnValue(answer.promise)

    await press("Sign in")
    await press("Ada Lovelace")
    expect(requests).toHaveBeenCalledTimes(1)

    await act(async () => answer.resolve(Response.json({})))
    await waitFor(() => expect(wentTo).toEqual(["/"]))
    requests.mockRestore()
    await press("Ada Lovelace")
    expect(wentTo).toEqual(["/"])
  })

  it("comes back to the page someone wanted", async () => {
    const { path, wentTo } = await openPage("/mentions")
    expect(path()).toBe("/sign-in?redirect=%2Fmentions")

    await fill("Email", "grace@example.com")
    await fill("Password", password)
    await press("Sign in")

    await waitFor(() => expect(wentTo).toEqual(["/mentions"]))
  })

  it("never leads to another site", async () => {
    const { wentTo } = await openPage("/sign-in?redirect=%2F%2Fevil.example")

    await fill("Email", "grace@example.com")
    await fill("Password", password)
    await press("Sign in")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
  })

  it("isn't shown to someone who's signed in, but is to a guest", async () => {
    expect((await openPage("/sign-in?redirect=%2Fmentions", day.ada)).path()).toBe("/mentions")

    expect((await openPage("/sign-in", day.dorothy)).path()).toBe("/sign-in")
    expect(screen.getByRole("heading", { name: "Write it together" })).toBeDefined()
  })
})

describe("signing up", () => {
  it("makes an account, which has no space yet", async () => {
    const { browser, wentTo, path } = await openPage("/sign-in?redirect=%2Fnew-space")
    await follow("Create an account")
    await waitFor(() => expect(path()).toBe("/sign-up?redirect=%2Fnew-space"))

    await fill("Your name", "Mary Jackson")
    await fill("Email", "mary@example.com")
    await fill(/^Password/, "a long password")
    await press("Create account")

    await waitFor(() => expect(wentTo).toEqual(["/new-space"]))
    expect((await openPage("/", browser)).path()).toBe("/new-space")
  })

  it("says so when the address has an account already", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    await openPage("/sign-up")

    await fill("Your name", "Grace Hopper")
    await fill("Email", "grace@example.com")
    await fill(/^Password/, "a long password")
    await press("Create account")

    expect((await screen.findByRole("alert")).textContent).toBe("User already exists. Use another email.")
  })

  it("keeps a password out of the address when it's sent before the page is ready", async () => {
    await openPage("/sign-in")

    expect(screen.getByLabelText<HTMLInputElement>(/^Password/).form?.method).toBe("post")
  })

  it("asks for a longer password", async () => {
    const { wentTo } = await openPage("/sign-up")
    await fill("Your name", "Mary Jackson")
    await fill("Email", "mary@example.com")
    await fill("Password", "short")
    await press("Create account")

    expect(await screen.findByText("Use at least 8 characters.")).toBeDefined()
    await fill("Password", "a long password")
    await press("Create account")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
  })

  it("lets a guest keep the spaces they're in", async () => {
    const { browser, wentTo } = await openPage("/sign-up", day.dorothy)
    expect(screen.getByText("You keep the spaces you’re in, on every device.")).toBeDefined()

    await fill("Your name", "Dorothy Vaughan")
    await fill("Email", "dorothy@example.com")
    await fill(/^Password/, "a long password")
    await press("Create account")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await browser.ask(() => getSpace())).toMatchObject({
      state: "in",
      space: { name: "Open day", viewer: { email: "dorothy@example.com", role: "writer" } }
    })
  })

  it("isn't shown to someone who has an account", async () => {
    expect((await openPage("/sign-up", day.ada)).path()).toBe("/")
  })
})

describe("starting a space", () => {
  it("opens the new space", async () => {
    const { browser, wentTo } = await openPage("/new-space", day.noor)
    expect(screen.queryByRole("link", { name: "Back to your pages" })).toBeNull()

    await fill(/^Name/, "Night school")
    await press("Start space")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await browser.ask(() => getSpace())).toMatchObject({ state: "in", space: { name: "Night school" } })
  })

  it("starts only one when the form is sent twice", async () => {
    const { wentTo } = await openPage("/new-space", day.noor)
    await fill(/^Name/, "Night school")
    const button = screen.getByRole("button", { name: "Start space" })

    await user.dblClick(button)

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await day.noor.ask(() => getSpace())).toMatchObject({ space: { spaces: [{ name: "Night school" }] } })
  })

  it("says why it couldn't, such as after signing out in another tab", async () => {
    await openPage("/new-space", day.ada)
    expect(screen.getByRole("link", { name: "Back to your pages" }).getAttribute("href")).toBe("/")
    await day.ada.post("/api/auth/sign-out")

    await fill(/^Name/, "Night school")
    await press("Start space")

    expect((await screen.findByRole("alert")).textContent).toBe("Sign in to start a space.")
  })

  it("takes an account, so a visitor signs in and a guest signs up first", async () => {
    expect((await openPage("/new-space")).path()).toBe("/sign-in?redirect=%2Fnew-space")
    expect((await openPage("/new-space", day.dorothy)).path()).toBe("/sign-up?redirect=%2Fnew-space")
  })
})

describe("a forgotten password", () => {
  it("is changed with a link from an email", async () => {
    const { path } = await openPage("/sign-in")
    await follow("Forgot password?")
    await screen.findByRole("heading", { name: "Forgot your password?" })
    await fill("Email", "grace@example.com")
    await press("Send link")
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeDefined()
    expect(
      screen.getByText("If grace@example.com has an account, a link to choose a new password is on its way.")
    ).toBeDefined()
    await follow("Back to sign in")
    await waitFor(() => expect(path()).toBe("/sign-in"))

    const link = /https:\S+/.exec(emails.messages[0]?.text ?? "")?.[0] ?? ""
    const { headers } = await new Browser().fetch(link)
    const { path: laterPath } = await openPage(headers.get("location")?.replace("https://pages.localhost", "") ?? "")
    await fill(/^New password/, "another long one")
    await press("Save password")

    expect(await screen.findByText("Password saved. Sign in with it.")).toBeDefined()
    expect(laterPath()).toBe("/sign-in")
    const browser = new Browser()
    await browser.post("/api/auth/sign-in/email", { email: "grace@example.com", password: "another long one" })
    expect(await nameIn(browser)).toBe("Grace Hopper")
  })

  it("needs a new link once the last one was used or has expired", async () => {
    await openPage("/reset-password")
    expect(screen.getByRole("heading", { name: "This link has expired" })).toBeDefined()
    expect(screen.getByRole("link", { name: "Send a new link" }).getAttribute("href")).toBe("/forgot-password")

    await openPage("/reset-password?token=used")
    await fill(/^New password/, "another long one")
    await press("Save password")
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid token")
  })
})
