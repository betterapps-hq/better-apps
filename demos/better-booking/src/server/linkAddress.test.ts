import { describe, expect, it } from "vite-plus/test"
import { linkAddress } from "./linkAddress"

describe("linkAddress", () => {
  it("is the app’s own once it’s deployed, since browsers won’t send its cookie anywhere else", () => {
    expect(linkAddress(new URL("https://booking.example.com/"))).toEqual({ baseUrl: "https://booking.example.com" })
  })

  it("is a short one under the app’s on your machine", () => {
    expect(linkAddress(new URL("http://booking.localhost:4394"))).toEqual({
      baseUrl: "http://btap.app.booking.localhost:4394",
      cookie: { domain: "booking.localhost" }
    })
  })
})
