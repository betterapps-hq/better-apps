import { expect, it } from "vite-plus/test"
import { shownAddress } from "./shownAddress"

it.each([
  ["https://btap.app.pages.localhost/s/open-day", "btap.app/s/open-day"],
  ["http://btap.app.pages.localhost:4200/s/open-day", "btap.app/s/open-day"],
  ["https://btap.app.pages.localhost", "btap.app"],
  ["https://pages.example.com/s/open-day", "pages.example.com/s/open-day"]
])("shows %s as %s", (address, shown) => {
  expect(shownAddress(address)).toBe(shown)
})
