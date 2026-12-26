import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { handleSignup } from "./waitlist.ts"

const options = { apiKey: "test-key", segmentId: "cloud", isAllowed: () => Promise.resolve(true) }

function signup(fields: Record<string, string>, changes: Partial<typeof options> = {}): Promise<Response> {
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    body.set(name, value)
  }
  return handleSignup(new Request("https://site.example/api/cloud-waitlist", { method: "POST", body }), {
    ...options,
    ...changes
  })
}

describe("handleSignup", () => {
  const resend = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal("fetch", resend)
  })

  afterEach(() => {
    resend.mockReset()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("adds a new contact to the list", async () => {
    resend.mockResolvedValueOnce(Response.json({ id: "1" }))

    expect((await signup({ email: " Sam@Example.com " })).status).toBe(200)
    expect(resend).toHaveBeenCalledTimes(1)
    const [address, request] = resend.mock.calls[0] ?? []
    expect(address).toBe("https://api.resend.com/contacts")
    expect(request?.body).toBe(JSON.stringify({ email: "sam@example.com", segments: [{ id: "cloud" }] }))
  })

  it("adds someone the account already knows without changing them, and gives the same answer", async () => {
    resend.mockResolvedValueOnce(Response.json({ id: "1" }))
    const fresh = await signup({ email: "sam@example.com" })
    resend.mockResolvedValueOnce(new Response("{}", { status: 422 })).mockResolvedValueOnce(Response.json({ id: "1" }))
    const known = await signup({ email: "sam@example.com" })

    expect(resend.mock.calls[2]?.[0]).toBe("https://api.resend.com/contacts/sam%40example.com/segments/cloud")
    expect(resend.mock.calls[2]?.[1]?.body).toBeUndefined()
    expect([known.status, await known.text()]).toEqual([fresh.status, await fresh.text()])
  })

  it("says so when the list can't be reached", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    resend.mockResolvedValue(new Response("{}", { status: 500 }))

    expect((await signup({ email: "sam@example.com" })).status).toBe(502)
    expect(String(log.mock.calls)).not.toContain("sam@example.com")
  })

  it("refuses what isn't an email address", async () => {
    for (const email of ["", "sam", "sam@", "sam @example.com", `${"a".repeat(250)}@example.com`]) {
      expect((await signup({ email })).status).toBe(400)
    }
    expect(resend).not.toHaveBeenCalled()
  })

  it("adds nobody when the hidden field is filled in", async () => {
    expect((await signup({ email: "sam@example.com", website: "https://spam.example" })).status).toBe(200)
    expect(resend).not.toHaveBeenCalled()
  })

  it("stops one visitor from signing up again and again", async () => {
    const response = await signup({ email: "sam@example.com" }, { isAllowed: () => Promise.resolve(false) })

    expect(response.status).toBe(429)
    expect(resend).not.toHaveBeenCalled()
  })
})
