import { describe, expect, it, vi } from "vite-plus/test"

vi.stubEnv("VITE_BOOKING_URL", "http://booking.localhost:4391")
const { domainAddress, ownDomainRewrite } = await import("./addresses")

const input = (url: string) => String(ownDomainRewrite.input!({ url: new URL(url) }))
const output = (url: string) => String(ownDomainRewrite.output!({ url: new URL(url) }))
const own = "http://book.example.com.booking.localhost:4391"
const page = "/book/book.example.com.booking.localhost"

describe("a studio’s own domain", () => {
  it("has its booking pages at the root, both ways", () => {
    for (const [shown, path] of [
      ["/", page],
      ["/piano-lesson?weeks=4", `${page}/piano-lesson?weeks=4`],
      ["/bookings/1#key=abc", `${page}/bookings/1#key=abc`]
    ]) {
      expect(input(`${own}${shown}`)).toBe(`${own}${path}`)
      expect(output(`${own}${path}`)).toBe(`${own}${shown}`)
    }
  })

  it("leaves short links and the app’s own calls where they are", () => {
    for (const path of ["/s/guitar", "/api/apps/scheduling/events", "/_serverFn/abc"]) {
      expect(input(`${own}${path}`)).toBe(`${own}${path}`)
    }
    // A page whose name only starts the same is still a page.
    expect(input(`${own}/singing`)).toBe(`${own}${page}/singing`)
  })

  it("changes nothing on the app’s own address", () => {
    const url = "http://booking.localhost:4391/book/hollis-street/piano-lesson"
    expect([input(url), output(url)]).toEqual([url, url])
  })

  it("opens under the app’s name on your machine", () => {
    expect(domainAddress({ hostname: "book.example.com", kind: "custom" })).toBe(own)
    expect(domainAddress({ hostname: "studio.booking.localhost", kind: "subdomain" })).toBe(
      "http://studio.booking.localhost:4391"
    )
  })
})
