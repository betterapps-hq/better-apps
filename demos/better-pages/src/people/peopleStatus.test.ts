import { describe, expect, it } from "vite-plus/test"
import { statusOf } from "./peopleStatus"

type State = Parameters<typeof statusOf>[0]

const someone = (name: string, status: "active" | "away" = "active") => ({
  id: name,
  userId: name,
  name,
  status,
  type: "user",
  metadata: { caret: null, isPointing: false, writer: null, said: 0 }
})

/** What's known about who's here, with some of it changed. */
const state = (changes: object = {}) =>
  ({ connection: "open", error: null, others: [], ...changes }) as unknown as State

describe("statusOf", () => {
  it("is nothing while everyone is just there", () => {
    expect(statusOf(state({ others: [someone("Grace Hopper")] }), [])).toBeNull()
  })

  it("says who's typing before who's away", () => {
    const others = [someone("Grace Hopper"), someone("Alan Turing", "away")]
    expect(statusOf(state({ others }), [])).toBe("Alan is away")
    expect(statusOf(state({ others }), [{ name: "Grace Hopper" }])).toBe("Grace is typing")
  })

  it.each([
    ["LIMIT_EXCEEDED", "Too many people are here to show them all"],
    ["REPLACED", "This page is open in too many of your tabs"],
    ["FORBIDDEN", "Can’t show who’s here right now"]
  ])("says why people can't be shown after %s, before anything else", (code, message) => {
    expect(statusOf(state({ connection: "refused", error: { code } }), [{ name: "Grace Hopper" }])).toBe(message)
  })
})
