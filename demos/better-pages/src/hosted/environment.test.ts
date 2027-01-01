import { afterEach, expect, it, vi } from "vite-plus/test"
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it.each([
  ["", "https://pages.example"],
  ["tiny", "https://pages.example"],
  ["x".repeat(36), "http://pages.example"]
])("requires a secret and a secure origin for hosted sign-in", async (secret, url) => {
  vi.stubEnv("BETTER_AUTH_SECRET", secret)
  vi.stubEnv("BETTER_APPS_ORIGIN", url)
  await expect(import("./environment.server")).rejects.toThrow("HTTPS origin")
})

it("keeps the public demo password and outbound email disabled on hosted deployments", async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(36))
  vi.stubEnv("BETTER_APPS_ORIGIN", "https://pages.example")
  const { env, sendEmail } = await import("./environment.server")
  expect(env.PAGES_DEMO).toBe(false)
  expect(env.VITE_PAGES_URL).toBe("https://pages.example")
  await expect(sendEmail()).resolves.toEqual({ ok: false })
})
