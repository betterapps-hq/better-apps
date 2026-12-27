import { expect, it } from "vite-plus/test"
import { linkAddress } from "./linkAddress"

it("opens links on btap.app under the app's own name on your machine, which gets their cookies", () => {
  expect(linkAddress(new URL("https://pages.localhost"))).toEqual({
    baseUrl: "https://btap.app.pages.localhost",
    cookie: { domain: "pages.localhost" }
  })
  expect(linkAddress(new URL("http://pages.localhost:4200/pages/plan")).baseUrl).toBe(
    "http://btap.app.pages.localhost:4200"
  )
})

it("opens links on the app's own address anywhere else, where a cookie from btap.app wouldn't reach it", () => {
  expect(linkAddress(new URL("https://pages.example.com/sign-in"))).toEqual({ baseUrl: "https://pages.example.com" })
  expect(linkAddress(new URL("https://notlocalhost.example"))).toEqual({ baseUrl: "https://notlocalhost.example" })
})
