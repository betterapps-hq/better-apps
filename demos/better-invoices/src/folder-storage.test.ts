import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"
import { folderStorage } from "./folder-storage.server"

let folder: string
let storage: ReturnType<typeof folderStorage>
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "better-invoices-storage-"))
  storage = folderStorage(folder)
})
afterEach(async () => rm(folder, { recursive: true, force: true }))

const put = async (key: string, text: string) =>
  storage.put(key, text, { size: Buffer.byteLength(text), contentType: "text/plain" })

/** The part of an object that a request for a range gets. */
async function read(key: string, options?: Parameters<typeof storage.get>[1]) {
  const object = await storage.get(key, options)
  return object && "body" in object ? { text: await new Response(object.body).text(), range: object.range } : object
}

describe("keeping a file", () => {
  it("gives back its bytes, type and size, also after a restart", async () => {
    const kept = await storage.put("attachments/a", new Blob(["héllo"]).stream(), { size: 6, contentType: "text/csv" })

    const restarted = folderStorage(folder)
    expect(await restarted.head("attachments/a")).toEqual({
      key: "attachments/a",
      size: 6,
      contentType: "text/csv",
      etag: kept.etag,
      uploadedAt: new Date("2026-11-06T12:00:00Z")
    })
    expect(await read("attachments/a")).toEqual({ text: "héllo", range: undefined })
  })

  it("changes its etag with its bytes", async () => {
    const [one, same, other] = [await put("a", "one"), await put("b", "one"), await put("a", "two")]

    expect(same.etag).toBe(one.etag)
    expect(other.etag).not.toBe(one.etag)
    expect(await read("a")).toMatchObject({ text: "two" })
  })

  it("refuses bytes that aren't as many as declared, and keeps nothing", async () => {
    await expect(storage.put("a", "four", { size: 5, contentType: "text/plain" })).rejects.toThrow(
      "The body holds 4 bytes, not the 5 it was declared with."
    )
    expect(await readdir(folder)).toEqual([])
  })

  it.each(["../outside", "attachments/../../outside", ""])(
    "refuses the key %j, which leaves the folder",
    async (key) => {
      await expect(put(key, "x")).rejects.toThrow("leaves the folder")
      await expect(storage.get(key)).rejects.toThrow("leaves the folder")
      await expect(storage.delete([key])).rejects.toThrow("leaves the folder")
    }
  )
})

describe("reading part of a file", () => {
  it.each([
    [{ offset: 2 }, "234567", { offset: 2, length: 6 }],
    [{ offset: 2, length: 3 }, "234", { offset: 2, length: 3 }],
    [{ offset: 6, length: 9 }, "67", { offset: 6, length: 2 }],
    [{ offset: 20 }, "", { offset: 8, length: 0 }],
    [{ suffix: 3 }, "567", { offset: 5, length: 3 }],
    [{ suffix: 20 }, "01234567", { offset: 0, length: 8 }]
  ])("reads %j of eight bytes", async (range, text, given) => {
    await put("a", "01234567")

    expect(await read("a", { range })).toEqual({ text, range: given })
  })

  it("reads an empty file", async () => {
    await put("a", "")

    expect(await read("a")).toEqual({ text: "", range: undefined })
  })

  it("leaves the bytes out when the etag it needs isn't the file's any more", async () => {
    const { etag } = await put("a", "one")

    expect(await read("a", { etagMatches: etag })).toMatchObject({ text: "one" })
    await put("a", "two")
    expect(await read("a", { etagMatches: etag })).toMatchObject({ key: "a", size: 3 })
    expect(await read("a", { etagMatches: etag })).not.toHaveProperty("text")
  })
})

it("has nothing for a file it doesn't keep, or no longer does", async () => {
  await put("a", "one")
  await put("b", "two")

  await storage.delete(["a", "never-there"])

  expect(await storage.head("a")).toBeNull()
  expect(await storage.get("a")).toBeNull()
  expect(await read("b")).toMatchObject({ text: "two" })
})
