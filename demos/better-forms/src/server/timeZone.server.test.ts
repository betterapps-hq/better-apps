import { expect, it } from "vite-plus/test"
import { currentBrowser } from "../../test/browser"
import { startWithSamples } from "../../test/startWithSamples"
import { timeZoneCookie } from "../lib/timeZoneCookie"
import { requestTimeZone } from "./timeZone.server"

startWithSamples()

it.each([
  ["Europe%2FParis", "Europe/Paris"],
  ["Nowhere", "UTC"],
  ["%", "UTC"]
])("reads “%s” in the cookie as the time zone %s", (saved, timeZone) => {
  currentBrowser().cookies.set(timeZoneCookie, saved)
  expect(requestTimeZone()).toBe(timeZone)
})
