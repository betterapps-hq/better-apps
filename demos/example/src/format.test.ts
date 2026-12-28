import { describe, expect, it } from "vite-plus/test"
import {
  formatAgo,
  formatDate,
  formatDay,
  formatMoment,
  formatMoney,
  formatMonth,
  formatSize,
  formatTime,
  plural,
  shownAddress,
  totalsByCurrency
} from "./format"

describe("money", () => {
  it.each([
    [158_360, "USD", "$1,583.60"],
    [1_362_550, "EUR", "€13,625.50"],
    [5, "USD", "$0.05"],
    // Yen have no smaller unit, and a dinar has a thousand of them.
    [1500, "JPY", "¥1,500"],
    [1234, "KWD", "KWD 1.234"]
  ])("shows %i in %s as %s", (amount, currency, shown) => {
    expect(formatMoney(amount, currency).replace("\u00A0", " ")).toBe(shown)
  })

  it("totals each currency on its own, the largest first", () => {
    const items = [
      { amount: 100, currency: "USD" },
      { amount: 900, currency: "EUR" },
      { amount: 250, currency: "USD" }
    ]

    expect(totalsByCurrency(items)).toEqual([
      { currency: "EUR", amount: 900 },
      { currency: "USD", amount: 350 }
    ])
  })
})

describe("dates and times", () => {
  it("shows a calendar date as that day, wherever its reader is", () => {
    expect(formatDate("2026-11-06")).toBe("Nov 6, 2026")
    expect(formatMonth("2026-12-01")).toBe("December 2026")
  })

  it("shows a moment in UTC", () => {
    // It's already the 7th in London, whose clocks are an hour ahead in the summer.
    const lateAtNight = new Date("2026-07-06T23:30:00Z")

    expect(formatTime(lateAtNight)).toBe("Jul 6, 2026, 11:30 PM UTC")
    expect(formatDay(lateAtNight)).toBe("Jul 6")
  })

  it("leaves out today", () => {
    const now = new Date("2026-12-28T12:00:00Z")

    expect(formatMoment(new Date("2026-12-28T09:12:00Z"), now)).toBe("9:12 AM UTC")
    expect(formatMoment(new Date("2026-12-26T09:12:00Z"), now)).toBe("Dec 26 at 9:12 AM UTC")
  })

  it.each([
    // A server's clock can be a little ahead of a browser's.
    ["2026-12-28T12:00:05Z", "just now"],
    ["2026-12-28T11:59:01Z", "just now"],
    ["2026-12-28T11:59:00Z", "1 minute ago"],
    ["2026-12-28T11:00:01Z", "59 minutes ago"],
    ["2026-12-28T11:00:00Z", "1 hour ago"],
    ["2026-12-27T12:00:01Z", "23 hours ago"],
    ["2026-12-27T12:00:00Z", "yesterday"],
    ["2026-12-26T23:59:00Z", "Dec 26, 2026"]
  ])("shows %s as %s, at noon on December 28", (time, shown) => {
    expect(formatAgo(new Date(time), new Date("2026-12-28T12:00:00Z"))).toBe(shown)
  })
})

describe("addresses", () => {
  it.each([
    ["https://btap.app.better-invoices.localhost/s/k3Jd9xQa", "btap.app/s/k3Jd9xQa"],
    ["https://go.acme.com.better-invoices.localhost:4000/s/k3Jd9xQa", "go.acme.com/s/k3Jd9xQa"],
    ["go.acme.com.better-invoices.localhost", "go.acme.com"],
    // An organization's subdomain is under the app's own name anyway.
    ["https://acme.better-invoices.localhost/s/k3Jd9xQa", "acme.better-invoices.localhost/s/k3Jd9xQa"],
    ["https://invoices.example.com/s/k3Jd9xQa", "invoices.example.com/s/k3Jd9xQa"]
  ])("shows %s as %s", (address, shown) => {
    expect(shownAddress(address)).toBe(shown)
  })
})

describe("counts and sizes", () => {
  it("counts one thing in the singular, and none or more in the plural", () => {
    expect([0, 1, 2].map((count) => plural(count, "invoice", "invoices"))).toEqual([
      "0 invoices",
      "1 invoice",
      "2 invoices"
    ])
  })

  it.each([
    [1, "1 byte"],
    [1023, "1023 bytes"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [1024 * 1024 - 1, "1,024 KB"],
    [1024 * 1024, "1 MB"],
    [10 * 1024 * 1024, "10 MB"]
  ])("shows %i bytes as %s", (bytes, shown) => {
    expect(formatSize(bytes)).toBe(shown)
  })
})
