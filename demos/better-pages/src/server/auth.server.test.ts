import { describe, expect, it, vi } from "vite-plus/test"
import { Browser } from "../../test/browser"
import { day as oneDay, hour, now } from "../../test/clock"
import { password } from "../../test/openDay"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { emails } from "../../test/site"
import { getAccount } from "../session/account.functions"

const day = setUpOpenDay()

const signIn = async (email: string, typed: string) => {
  const browser = new Browser()
  const response = await browser.fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: typed })
  })
  return { browser, status: response.status }
}

describe("someone who forgot their password", () => {
  /** Asks for the email, and returns the secret in its link. */
  async function askForLink(email: string) {
    await new Browser().post("/api/auth/request-password-reset", { email, redirectTo: "/reset-password" })
    const [message] = emails.messages
    const link = /https:\/\/pages\.localhost\S+/.exec(message?.text ?? "")?.[0]
    const followed = link ? await new Browser().fetch(link) : null
    const page = followed && new URL(followed.headers.get("location") ?? "")
    return { message, page, token: page?.searchParams.get("token") }
  }

  it("gets an email with a link to choose a new one, and signs in with that", async () => {
    const { message, page, token } = await askForLink("grace@example.com")
    expect(message).toMatchObject({
      to: [{ email: "grace@example.com", name: "Grace Hopper" }],
      subject: "Choose a new password for Better Pages"
    })
    expect(message?.text).toContain("Hi Grace Hopper,")
    expect(page?.pathname).toBe("/reset-password")

    await new Browser().post("/api/auth/reset-password", { newPassword: "another long one", token })

    expect((await signIn("grace@example.com", password)).status).toBe(401)
    expect((await signIn("grace@example.com", "another long one")).status).toBe(200)
    // Whoever was signed in with the old one isn't anymore.
    expect(await day.grace.ask(() => getAccount())).toBeNull()
  })

  it("can use the link once, for an hour", async () => {
    const { token } = await askForLink("grace@example.com")
    const choose = async (newPassword: string) =>
      new Browser().post("/api/auth/reset-password", { newPassword, token }).then(
        () => "changed",
        () => "refused"
      )

    expect([await choose("the first choice"), await choose("the second choice")]).toEqual(["changed", "refused"])

    emails.clear()
    const second = await askForLink("alan@example.com")
    vi.setSystemTime(now.getTime() + hour + 1000)
    await expect(
      new Browser().post("/api/auth/reset-password", { newPassword: "much too late", token: second.token })
    ).rejects.toThrow("INVALID_TOKEN")
  })

  it("isn't told whether an address has an account", async () => {
    const { message } = await askForLink("nobody@example.com")

    expect(message).toBeUndefined()
  })
})

describe("a session", () => {
  it("says whether someone has an account or only gave a name", async () => {
    expect(await day.ada.ask(() => getAccount())).toEqual({ isGuest: false })
    expect(await day.dorothy.ask(() => getAccount())).toEqual({ isGuest: true })
    expect(await new Browser().ask(() => getAccount())).toBeNull()
  })

  it("lasts 30 days", async () => {
    const { browser } = await signIn("ada@example.com", password)
    vi.setSystemTime(now.getTime() + 30 * oneDay - 5000)
    expect(await browser.ask(() => getAccount())).toEqual({ isGuest: false })

    // Being seen that day made it last longer, for whoever was.
    vi.setSystemTime(now.getTime() + 30 * oneDay + 5000)
    expect(await day.grace.ask(() => getAccount())).toBeNull()
  })

  it("ends when someone signs out", async () => {
    await day.ada.post("/api/auth/sign-out")

    expect(await day.ada.ask(() => getAccount())).toBeNull()
  })

  it("starts in the first space someone joined, also when they've started one since", async () => {
    const { createSpace, getSpace } = await import("../spaces/spaces.functions")
    await day.alan.ask(() => createSpace({ data: { name: "Night school" } }))
    const { browser } = await signIn("alan@example.com", password)

    expect(await browser.ask(() => getSpace())).toMatchObject({ state: "in", space: { id: day.spaceId } })
  })
})
