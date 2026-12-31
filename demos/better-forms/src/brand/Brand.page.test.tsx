import { form } from "@schema"
import { screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { db } from "void/db"
import { letPagesDraw } from "../../test/drawing"
import { addFiles, pdf, photo } from "../../test/files"
import { allow, click, openPage, press, refuse, isShown, type, valueOf } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"
import { readBrand } from "../server/brand.server"

startWithSamples()

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, "EyeDropper")
})

async function savedBrand() {
  const [any] = await db.select().from(form)
  return readBrand(any!.orgId)
}

it("finds the colors in a new logo, and saves one", async () => {
  letPagesDraw([10, 112, 83], [255, 255, 255], [138, 63, 196])
  await openPage("/brand", "Alex")
  expect(screen.getByRole("button", { name: "Save changes" }).getAttribute("aria-disabled")).toBe("true")
  await addFiles("Change it", photo("new-logo.png"))
  expect(await isShown("new-logo.png")).toBe(true)
  await click(await screen.findByRole("radio", { name: /#8A3FC4/ }))
  await press("Save changes")
  expect(await isShown(/^Saved\. Your form uses it now\.$/)).toBe(true)
  expect(await savedBrand()).toMatchObject({
    color: "#8A3FC4",
    logoName: "new-logo.png",
    logoColors: ["#0A7053", "#8A3FC4"]
  })
})

it("says so when a logo can’t be used", async () => {
  await openPage("/brand", "Alex")
  await addFiles("Change it", pdf("logo.pdf"))
  expect(await isShown("Choose an SVG, PNG, JPEG or WebP file.")).toBe(true)
})

it("goes without a logo, with a color to pick", async () => {
  await openPage("/brand", "Alex")
  await press("Remove the logo")
  await screen.findByRole("heading", { name: "Or pick a color" })
  await click(screen.getByRole("radio", { name: /^Berry/ }))
  await press("Save changes")
  expect(await isShown(/^Saved/)).toBe(true)
  expect(await savedBrand()).toMatchObject({ color: "#A3246B", logoFileId: null, logoColors: [] })
})

it("takes an exact color, and says what a light one changes", async () => {
  await openPage("/brand", "Alex")
  await type("Or type your exact color", "#ffe")
  await type("Or type your exact color", "#fz")
  expect(await isShown("A color looks like #2C51D2.")).toBe(true)
  await type("Or type your exact color", "ffe46b")
  expect(await isShown(/^This color is light/)).toBe(true)
  refuse("/_serverFn/", "Not now.")
  await press("Save changes")
  expect(await isShown("Not now.")).toBe(true)
  allow()
  await press("Save changes")
  await waitFor(async () => expect((await savedBrand()).color).toBe("#FFE46B"))
})

it("picks a color from the screen, where the browser can", async () => {
  const open = vi.fn<() => Promise<{ sRGBHex: string }>>(async () => ({ sRGBHex: "#0d6a84" }))
  Object.assign(window, {
    EyeDropper: class {
      open = open
    }
  })
  await openPage("/brand", "Alex")
  await press("Pick on screen")
  await waitFor(() => expect(valueOf("Or type your exact color")).toBe("#0D6A84"))
  open.mockRejectedValue(new DOMException("Closed", "AbortError"))
  await press("Pick on screen")
  expect(valueOf("Or type your exact color")).toBe("#0D6A84")
})

it("keeps the brand from members", async () => {
  const router = await openPage("/brand", "Theo")
  expect(router.state.location.pathname).toBe("/")
})
