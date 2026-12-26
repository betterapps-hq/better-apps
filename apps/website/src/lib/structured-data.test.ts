import { describe, expect, it } from "vite-plus/test"
import { breadcrumbs, siteFacts, toScript } from "./structured-data.ts"

const site = new URL("https://example.com")

describe("siteFacts", () => {
  it("links the site to the organization that publishes it", () => {
    const { "@graph": graph } = siteFacts(site, ["https://github.com/example"])

    expect(graph).toMatchObject([
      { "@id": "https://example.com/#organization", logo: "https://example.com/favicon.svg" },
      { url: "https://example.com/", publisher: { "@id": "https://example.com/#organization" } }
    ])
  })
})

describe("breadcrumbs", () => {
  it("lists the home page, then the page, with full addresses", () => {
    expect(breadcrumbs(site, { name: "Comments", path: "/features/comments/" })).toMatchObject({
      itemListElement: [
        { position: 1, item: "https://example.com/" },
        { position: 2, name: "Comments", item: "https://example.com/features/comments/" }
      ]
    })
  })
})

describe("toScript", () => {
  it("can't end the script element it's written into", () => {
    const script = toScript(breadcrumbs(site, { name: "</script>", path: "/" }))

    expect(script).not.toContain("<")
    expect(JSON.parse(script)).toMatchObject({ itemListElement: [{}, { name: "</script>" }] })
  })
})
