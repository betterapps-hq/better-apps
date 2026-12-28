import { describe, expect, it } from "vite-plus/test"
import { createKeyring, markOf, UnreadableError } from "./encryption.js"

const first = "the first key of the app, long enough"
const second = "the second key of the app, long enough"

describe("createKeyring", () => {
  it("reads what it stored, and never stores the same text twice in the same way", async () => {
    const keyring = createKeyring(first)
    const stored = await keyring.encrypt("destination_1", "whsec_secret")
    expect(stored).not.toContain("whsec_secret")
    expect(stored).not.toContain(first)
    expect(await keyring.decrypt("destination_1", stored)).toBe("whsec_secret")
    expect(await keyring.encrypt("destination_1", "whsec_secret")).not.toBe(stored)
  })

  it("doesn't read what was stored for another destination", async () => {
    const keyring = createKeyring(first)
    const stored = await keyring.encrypt("destination_1", "whsec_secret")
    await expect(keyring.decrypt("destination_2", stored)).rejects.toThrow(UnreadableError)
  })

  it("reads what an earlier key stored, and stores with the first", async () => {
    const stored = await createKeyring(first).encrypt("destination_1", "whsec_secret")
    const both = createKeyring([second, first])
    expect(await both.decrypt("destination_1", stored)).toBe("whsec_secret")
    const [earlier, ...others] = await both.earlierPrefixes()
    expect(others).toEqual([])
    expect(stored.startsWith(earlier!)).toBe(true)
    const again = await both.encrypt("destination_1", "whsec_secret")
    expect(again.startsWith(earlier!)).toBe(false)
    expect(await createKeyring(second).decrypt("destination_1", again)).toBe("whsec_secret")
  })

  it("keeps the mark of what it encrypts again, and gives a new one to what's entered anew", async () => {
    const stored = await createKeyring(first).encrypt("destination_1", "whsec_secret")
    const both = createKeyring([second, first])
    const again = await both.encryptAgain("destination_1", stored)
    expect(again).not.toBe(stored)
    expect(markOf(again)).toBe(markOf(stored))
    expect(await createKeyring(second).decrypt("destination_1", again)).toBe("whsec_secret")
    expect(markOf(await both.encrypt("destination_1", "whsec_secret"))).not.toBe(markOf(stored))
    await expect(both.encryptAgain("destination_2", stored)).rejects.toThrow(UnreadableError)
    expect(markOf("damaged")).toBe("damaged")
  })

  it("has no earlier keys when a key is listed twice", async () => {
    expect(await createKeyring(first).earlierPrefixes()).toEqual([])
    expect(await createKeyring([first, first]).earlierPrefixes()).toEqual([])
  })

  it("says that it can't read what's damaged or has no key, without the key or the text", async () => {
    const stored = await createKeyring(first).encrypt("destination_1", "whsec_secret")
    const keyring = createKeyring(first)
    const flipped = `${stored.slice(0, -4)}${stored.endsWith("AAA=") ? "BBB=" : "AAA="}`
    for (const damaged of ["", "nonsense", stored.slice(0, 20), flipped]) {
      await expect(keyring.decrypt("destination_1", damaged)).rejects.toThrow("No `encryptionKey` opens this.")
    }
    await expect(createKeyring(second).decrypt("destination_1", stored)).rejects.toThrow(UnreadableError)
  })

  it.each([[""], ["short"], [[]], [[first, "short"]]])("needs keys that nobody can guess: %o", (key) => {
    expect(() => createKeyring(key)).toThrow("Webhooks needs an `encryptionKey` of at least 32 characters.")
  })
})
