import { expect, it } from "vite-plus/test"
import { linkAddress } from "./link-address"

it("opens links under the app's own name on your machine, which gets their cookies too", () => {
  expect(linkAddress(new URL("https://better-invoices.localhost:4000/invoices"))).toEqual({
    baseUrl: "https://btap.app.better-invoices.localhost:4000",
    cookie: { domain: "better-invoices.localhost" }
  })
})

it("opens links on the app's own address anywhere else, since btap.app's cookies wouldn't reach it", () => {
  expect(linkAddress(new URL("https://invoices.example.com/"))).toEqual({ baseUrl: "https://invoices.example.com" })
})
