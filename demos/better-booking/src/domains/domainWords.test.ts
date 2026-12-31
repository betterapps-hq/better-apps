import type { Domain } from "@better-apps/domains/react"
import { describe, expect, it } from "vite-plus/test"
import { aboutDomain, describeChecks } from "./domainWords"

const record = { type: "CNAME", name: "book.example.com", value: "customers.example.com", purpose: "routing" } as const

const domain = {
  id: "1",
  hostname: "book.example.com",
  kind: "custom",
  status: "pending",
  primary: false,
  records: [{ ...record, found: false }],
  error: null,
  lastCheckedAt: null,
  nextCheckAt: null
} as unknown as Domain

const now = new Date("2027-01-04T08:00:00Z")

describe("what a domain says about itself", () => {
  it.each<[string, Partial<Domain>, string]>([
    ["one record to add", {}, "Add this record where you manage this domain’s DNS. We’ll keep checking for it."],
    [
      "two records to add, though the last check failed",
      {
        records: [
          { ...record, found: false },
          { ...record, found: true }
        ],
        error: "A record is missing."
      } as never,
      "Add these two records where you manage this domain’s DNS. We’ll keep checking for them."
    ],
    [
      "why it doesn’t work, once its records are there",
      { records: [{ ...record, found: true }], error: "Its certificate was refused." } as never,
      "Its certificate was refused."
    ],
    ["why it failed", { status: "failed", error: "It took too long." } as never, "It took too long."],
    [
      "that it’s the one in use",
      { status: "active", primary: true },
      "Your booking pages and short links use this address."
    ],
    ["that it works too", { status: "active" }, "Links to it work too. Make it primary to use it on new ones."],
    [
      "that the free one keeps working",
      { status: "active", kind: "subdomain" },
      "Your free address. It keeps working next to your own domain."
    ]
  ])("is %s", (_name, changed, words) => {
    expect(aboutDomain({ ...domain, ...changed })).toBe(words)
  })

  it.each<[string, string | null, string | null, string]>([
    ["never", null, null, "Not checked yet."],
    [
      "since the page’s clock last moved",
      "2027-01-04T08:00:05Z",
      "2027-01-04T08:05:00Z",
      "Checked just now. Next check in 5 minutes."
    ],
    ["less than a minute ago", "2027-01-04T07:59:01Z", null, "Checked just now."],
    ["a minute ago", "2027-01-04T07:59:00Z", null, "Checked 1 minute ago."],
    ["a while ago", "2027-01-04T07:58:00Z", "2027-01-04T08:05:00Z", "Checked 2 minutes ago. Next check in 5 minutes."],
    [
      "a while ago, and it’s due",
      "2027-01-04T07:00:00Z",
      "2027-01-04T07:59:00Z",
      "Checked 1 hour ago. Next check any moment now."
    ]
  ])("says when it was checked: %s", (_name, lastCheckedAt, nextCheckAt, words) => {
    const date = (value: string | null) => (value ? new Date(value) : null)
    expect(
      describeChecks({ ...domain, lastCheckedAt: date(lastCheckedAt), nextCheckAt: date(nextCheckAt) } as never, now)
    ).toBe(words)
  })
})
