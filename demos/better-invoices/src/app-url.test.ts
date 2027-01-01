import { beforeEach, expect, it, vi } from "vite-plus/test"

beforeEach(() => void vi.resetModules())

const start = async (address: string | undefined, mode = "development") => {
  vi.stubEnv("BETTER_AUTH_URL", address)
  vi.stubEnv("NODE_ENV", mode)
  return (await import("./app-url")).appUrl.origin
}

it.each(["http://localhost:3000", "https://better-invoices-preview.localhost"])("runs at %s", async (address) => {
  expect(await start(address, "production")).toBe(address)
})

it.each([
  ["on a server", "https://invoices.example.com", "production"],
  ["where a name only looks local", "https://localhost.example.com", "development"],
  ["once it's built, without knowing where it is", undefined, "production"]
])("doesn't run %s, since its passwords are public", async (_, address, mode) => {
  await expect(start(address, mode)).rejects.toThrow("This example only runs on your own machine.")
})

it.each(["azure", "aws"])("only accepts the deployed HTTPS origin for %s sign-in", async (mode) => {
  vi.stubEnv("MODE", mode)
  const origin = "https://example.azurecontainerapps.io"
  vi.stubEnv("BETTER_APPS_ORIGIN", origin)
  expect(await start(origin, "production")).toBe(origin)
  vi.resetModules()
  await expect(start("https://another.example", "production")).rejects.toThrow("HTTPS origin")
  vi.resetModules()
  vi.stubEnv("BETTER_APPS_ORIGIN", "http://example.azurecontainerapps.io")
  await expect(start("http://example.azurecontainerapps.io", "production")).rejects.toThrow("HTTPS origin")
})
