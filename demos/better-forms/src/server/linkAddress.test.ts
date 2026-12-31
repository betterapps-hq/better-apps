import { expect, it } from "vite-plus/test"
import { linkAddress } from "./linkAddress"

it("opens short links under the app’s name on your machine", () => {
  expect(linkAddress(new URL("http://forms.localhost:4211"), "btap.app")).toEqual({
    baseUrl: "http://btap.app.forms.localhost:4211",
    zone: "btap.app.forms.localhost",
    cookie: { domain: "forms.localhost" }
  })
})

it("opens them on the zone online, or on the app’s own address without one", () => {
  const app = new URL("https://better-forms.example.workers.dev")
  expect(linkAddress(app, "btap.app")).toEqual({
    baseUrl: "https://btap.app",
    zone: "btap.app",
    cookie: { domain: "btap.app" }
  })
  expect(linkAddress(app)).toEqual({ baseUrl: app.origin, zone: "btap.app" })
})
