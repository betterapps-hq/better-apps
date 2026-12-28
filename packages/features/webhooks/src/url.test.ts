import { describe, expect, it } from "vite-plus/test"
import { findUrlProblem } from "./url.js"

const problem = (url: string) => findUrlProblem(url, { allowLocal: false })

describe("findUrlProblem", () => {
  it.each([
    "https://example.com",
    "https://hooks.example.com:8443/a/b?c=d#e",
    "HTTPS://EXAMPLE.COM/",
    "https://example.com./",
    "https://münchen.example/",
    "https://localhost.example.com/",
    "https://mylocal.example.com/"
  ])("takes %s", (url) => {
    expect(problem(url)).toBeNull()
  })

  it.each(["", "example.com/webhooks", "/webhooks", "https://", "https://exa mple.com"])(
    "needs a full address: %o",
    (url) => {
      expect(problem(url)).toBe("Use a full address, such as https://example.com/webhooks.")
    }
  )

  it.each([
    "http://example.com/",
    "ftp://example.com/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "wss://example.com"
  ])("needs https: %s", (url) => {
    expect(problem(url)).toBe("Use an address that starts with https://.")
  })

  it.each(["https://user@example.com/", "https://:password@example.com/", "https://user:password@example.com/"])(
    "refuses a password: %s",
    (url) => {
      expect(problem(url)).toBe("Remove the user name and password from the address.")
      expect(findUrlProblem(url, { allowLocal: true })).toBe("Remove the user name and password from the address.")
    }
  )

  it.each([
    "https://127.0.0.1/",
    "https://127.1/",
    "https://0x7f.0.0.1/",
    "https://0177.0.0.1/",
    "https://2130706433/",
    "https://0/",
    "https://1.1.1.1/",
    "https://1.1.1.1./",
    "https://１２７.0.0.1/",
    "https://[::1]/",
    "https://[::ffff:10.0.0.1]/",
    "https://[2606:4700:4700::1111]/"
  ])("refuses an IP address: %s", (url) => {
    expect(problem(url)).toBe("Use a hostname instead of an IP address.")
  })

  it.each([
    "https://localhost/",
    "https://LOCALHOST/",
    "https://localhost./",
    "https://app.localhost/",
    "https://printer/",
    "https://printer.local/",
    "https://db.internal/",
    "https://metadata.google.internal/",
    "https://nas.home.arpa/",
    "https://wiki.corp/",
    "https://wiki.corp../"
  ])("refuses a name that only means something nearby: %s", (url) => {
    expect(problem(url)).toBe("Use an address that anyone on the internet can reach.")
  })

  it("takes this computer's own addresses in development, and still no other kinds", () => {
    const local = (url: string) => findUrlProblem(url, { allowLocal: true })
    expect(local("http://localhost:3000/webhooks")).toBeNull()
    expect(local("http://127.0.0.1:3000")).toBeNull()
    expect(local("https://printer.local")).toBeNull()
    expect(local("ftp://localhost")).toBe("Use an address that starts with https://.")
  })
})
