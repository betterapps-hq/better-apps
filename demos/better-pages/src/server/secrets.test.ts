import { expect, it, vi } from "vite-plus/test"

it("doesn't start with the secrets of development anywhere else", async () => {
  vi.stubEnv("DEV", false)

  await expect(import("./app.server")).rejects.toThrow(
    "Set BETTER_AUTH_SECRET and ATTACHMENTS_SECRET to at least 32 random characters each."
  )
})
