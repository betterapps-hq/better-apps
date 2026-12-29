import { describe, expect, it } from "vite-plus/test"
import { inv1, setup } from "../test/app.js"
import { fileSubjectType } from "./index.js"

const salaries = { subjectType: "invoice", subjectId: "inv-salaries" } as const

describe("a feature that hears every event", () => {
  /** What it has heard since the last time. */
  const heardBy = (t: ReturnType<typeof setup>) =>
    t.heard.splice(0).map(({ type, orgId, isRestricted, data }) => {
      const { reason } = data as { reason?: string }
      return { type, orgId, isRestricted, ...(reason === undefined ? {} : { reason }) }
    })

  it("hears which organization a file is in, and that only the organization's own are for everyone", async () => {
    const t = setup()
    await t.upload("bob", { owner: "org" })
    await t.upload("bob", { owner: "user" })
    await t.upload("bob", { subjectType: "invoice" })
    expect(heardBy(t)).toEqual([
      { type: "file.uploaded", orgId: "acme", isRestricted: false },
      { type: "file.uploaded", orgId: "acme", isRestricted: true },
      // A draft isn't in an organization until it's on a record.
      { type: "file.uploaded", orgId: null, isRestricted: true }
    ])
  })

  it("hears what happens to a record's files, unless the app says that the record is restricted", async () => {
    const t = setup()
    const { file } = await t.upload("bob", inv1)
    const { file: second } = await t.upload("bob", inv1)
    await t.api.reorder({ ...inv1, fileIds: [second.id, file.id] }, t.as("bob"))
    await t.api.detach({ ...inv1, fileId: file.id }, t.as("bob"))
    expect(heardBy(t).filter(({ type }) => type.startsWith("attachment"))).toEqual([
      { type: "attachment.added", orgId: "acme", isRestricted: false },
      { type: "attachment.added", orgId: "acme", isRestricted: false },
      { type: "attachments.reordered", orgId: "acme", isRestricted: false },
      { type: "attachment.removed", orgId: "acme", isRestricted: false, reason: "detached" }
    ])

    const { file: secret } = await t.upload("bob", salaries)
    await t.api.detach({ ...salaries, fileId: secret.id }, t.as("bob"))
    expect(heardBy(t).filter(({ type }) => type.startsWith("attachment"))).toEqual([
      { type: "attachment.added", orgId: "acme", isRestricted: true },
      { type: "attachment.removed", orgId: "acme", isRestricted: true, reason: "detached" }
    ])
  })

  it("hears which file and which record it's about", async () => {
    const t = setup()
    const { file } = await t.upload("ada", { owner: "org" })
    await t.api.attach({ ...inv1, fileIds: [file.id] }, t.as("bob"))
    const { file: second } = await t.upload("bob", inv1)
    await t.api.reorder({ ...inv1, fileIds: [second.id, file.id] }, t.as("bob"))
    await t.api.deleteFile({ fileId: file.id }, t.as("ada"))
    const first = { subjectType: fileSubjectType, subjectId: file.id }
    const other = { subjectType: fileSubjectType, subjectId: second.id }
    expect(t.heard.map(({ type, subjects }) => [type, subjects])).toEqual([
      ["file.uploaded", [first]],
      ["attachment.added", [first, inv1]],
      ["attachment.added", [other, inv1]],
      ["file.uploaded", [other]],
      ["attachments.reordered", [inv1]],
      ["attachment.removed", [first, inv1]],
      ["file.deleted", [first]]
    ])
  })

  it("hears that what goes with a record or a person is restricted, and what goes with a deleted file isn't", async () => {
    const t = setup()
    const { file: shared } = await t.upload("ada", { owner: "org" })
    const { file: own } = await t.upload("bob", { owner: "user" })
    await t.api.attach({ ...inv1, fileIds: [shared.id, own.id] }, t.as("bob"))
    await t.upload("ada", inv1)
    t.heard.length = 0

    await t.api.deleteFile({ fileId: shared.id }, t.as("ada"))
    expect(heardBy(t)).toEqual([
      { type: "attachment.removed", orgId: "acme", isRestricted: false, reason: "fileDeleted" },
      { type: "file.deleted", orgId: "acme", isRestricted: false, reason: "deleted" }
    ])

    await t.api.removeUser({ userId: "bob" })
    expect(heardBy(t)).toEqual([
      { type: "attachment.removed", orgId: "acme", isRestricted: true, reason: "userRemoved" },
      { type: "file.deleted", orgId: "acme", isRestricted: true, reason: "userRemoved" }
    ])

    await t.api.removeSubject(inv1)
    expect(heardBy(t)).toEqual([
      { type: "attachment.removed", orgId: "acme", isRestricted: true, reason: "subjectRemoved" },
      { type: "file.deleted", orgId: "acme", isRestricted: true, reason: "subjectRemoved" }
    ])
  })

  it("has an example of each", () => {
    const without = Object.entries(setup().feature.events).filter(([, event]) => event.getOrgId && !event.example)
    expect(without).toEqual([])
  })
})

describe("a file in an event", () => {
  it("doesn't have what only the storage needs", async () => {
    const t = setup()
    const { file } = await t.upload("bob", inv1)
    expect(t.events("file.uploaded")[0]?.data).toMatchObject({ file: { id: file.id, name: "notes.txt" } })
    for (const { data } of [...t.events("file.uploaded"), ...t.events("attachment.added")]) {
      const sent = (data as { file: object }).file
      expect(sent).not.toHaveProperty("storageKey")
      expect(sent).not.toHaveProperty("etag")
      expect(sent).not.toHaveProperty("uploadTokenHash")
    }
  })
})

describe("the subject type for a file", () => {
  it("is restricted unless the organization keeps the file, or it's on a record that everyone there may know of", async () => {
    const t = setup()
    const isRestricted = async (fileId: string) =>
      t.app.subjects.isRestricted({ subjectType: "attachments.file", subjectId: fileId })
    const { file: shared } = await t.upload("bob", { owner: "org" })
    const { file: own } = await t.upload("bob", { owner: "user" })
    const { file: secret } = await t.upload("bob", salaries)
    expect(await isRestricted(shared.id)).toBe(false)
    expect(await isRestricted(own.id)).toBe(true)
    expect(await isRestricted(secret.id)).toBe(true)
    expect(await isRestricted("missing")).toBe(true)

    await t.api.attach({ ...salaries, fileIds: [own.id] }, t.as("bob"))
    expect(await isRestricted(own.id)).toBe(true)
    await t.api.attach({ ...inv1, fileIds: [own.id] }, t.as("bob"))
    expect(await isRestricted(own.id)).toBe(false)
  })
})
