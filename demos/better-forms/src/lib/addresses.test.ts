import { expect, it } from "vite-plus/test"
import { appOrigin } from "../../test/origins"
import { homeAddress, ownDomainRewrite, shownAddress, shownHost } from "./addresses"

const own = "http://forms.example.com.forms.localhost"
const arrives = (address: string) => String(ownDomainRewrite.input!({ url: new URL(address) }))
const shows = (address: string) => String(ownDomainRewrite.output!({ url: new URL(address) }))

it("shows an organization’s forms at the root of its own domain", () => {
  expect(arrives(`${own}/volunteer`)).toBe(`${own}/f/forms.example.com.forms.localhost/volunteer`)
  expect(arrives(`${own}/`)).toBe(`${own}/f/forms.example.com.forms.localhost`)
  expect(shows(`${own}/f/forms.example.com.forms.localhost/volunteer`)).toBe(`${own}/volunteer`)
  expect(shows(`${own}/f/forms.example.com.forms.localhost`)).toBe(`${own}/`)
})

it("leaves short links, the features’ addresses and the app’s own pages alone", () => {
  for (const address of [`${own}/s/library`, `${own}/api/apps/domains`, `${appOrigin}/people`]) {
    expect(arrives(address)).toBe(address)
  }
  expect(shows(`${appOrigin}/f/harbor-repair/volunteer`)).toBe(`${appOrigin}/f/harbor-repair/volunteer`)
})

it("writes addresses the way people do", () => {
  expect(shownAddress(`${own}/volunteer`)).toBe("forms.example.com/volunteer")
  expect(shownAddress("https://btap.app/")).toBe("btap.app")
  expect(shownHost("btap.app.forms.localhost")).toBe("btap.app")
  expect(homeAddress("/privacy")).toBe(`${appOrigin}/privacy`)
})
