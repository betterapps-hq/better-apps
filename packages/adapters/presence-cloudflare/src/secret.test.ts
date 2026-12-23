import { describe, expect, it } from "vite-plus/test"
import { isSame, readSecret } from "./secret.js"

const secret = "a-test-secret-with-32-characters"

describe("the shared secret", () => {
  it("has at least 32 characters", () => {
    expect(readSecret(secret)).toBe(secret)
    expect(readSecret(() => secret)).toBe(secret)
    expect(readSecret(secret.slice(1))).toBeNull()
    expect(readSecret(undefined)).toBeNull()
  })

  it("matches only itself", async () => {
    expect(await isSame(secret, secret)).toBe(true)
    expect(await isSame(`${secret}x`, secret)).toBe(false)
    expect(await isSame("", secret)).toBe(false)
  })
})
