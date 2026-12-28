import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { readRetryAfter } from "./answer.js"

afterEach(() => void vi.useRealTimers())

describe("readRetryAfter", () => {
  it("reads seconds and dates", () => {
    vi.useFakeTimers({ now: new Date("2027-01-04T08:00:00.000Z"), toFake: ["Date"] })
    expect(readRetryAfter("120")).toBe(120)
    expect(readRetryAfter(" 120 ")).toBe(120)
    expect(readRetryAfter("Mon, 04 Jan 2027 08:02:00 GMT")).toBe(120)
  })

  it.each([null, undefined, "", "0", "-5", "soon", "Mon, 04 Jan 2027 07:00:00 GMT"])("ignores %o", (header) => {
    vi.useFakeTimers({ now: new Date("2027-01-04T08:00:00.000Z"), toFake: ["Date"] })
    expect(readRetryAfter(header)).toBeNull()
  })
})
