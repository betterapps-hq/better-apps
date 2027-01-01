import { createTestApp } from "@better-apps/testing"
import { beforeEach, expect, it, vi } from "vite-plus/test"
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs"
import { createSubjects } from "../server/features"
import { pageTexts } from "../text/textFeature"
import { documents } from "./documents.server"

const sql = vi.hoisted(() => ({
  query: vi.fn<(statement: string, args?: unknown[]) => Promise<unknown>>(),
  release: vi.fn<() => void>()
}))
vi.mock("./database.server", () => ({ pool: { connect: async () => sql } }))

const pageId = "open-day-plan"
const encoded = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")
const vector = encoded(encodeStateVector(new Doc()))
const request = () => {
  const { app, identity } = createTestApp({
    users: [
      { id: "ada", name: "Ada", orgId: "a", roles: ["writer"] },
      { id: "grace", name: "Grace", orgId: "a", roles: [] },
      { id: "other", name: "Other", orgId: "b", roles: ["writer"] }
    ],
    subjects: createSubjects({ spacesOf: async (ids) => ids.map((id) => (id === pageId ? "a" : null)) }),
    features: [
      pageTexts({
        rooms: documents,
        canWrite: (actor) => actor.roles.includes("writer"),
        rules: { canJoinWhenShared: () => false }
      })
    ]
  })
  return (userId: string, path: string, body: object) =>
    app.handler(
      new Request("https://app.test/api/apps/texts/pages/" + pageId + "/" + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...identity.headers(userId) },
        body: JSON.stringify(body)
      })
    )
}
beforeEach(() => {
  let document: Buffer | null = null
  sql.query.mockReset()
  sql.release.mockClear()
  sql.query.mockImplementation(async (statement, args) => {
    if (statement.startsWith("SELECT")) {
      return { rows: [{ document }] }
    }
    if (statement.startsWith("UPDATE")) {
      document = args?.[0] as Buffer
    }
    return {}
  })
})

it("stores the merged update and lets a viewer sync it without taking the writer lock", async () => {
  const ask = request()
  expect(await (await ask("ada", "tickets", {})).json()).toEqual({ pageId, canWrite: true })
  const first = await documents.outline(pageId)
  expect(first.title).toBe("How we get through open day")
  const writer = new Doc()
  writer.getText("note").insert(0, "An edit")
  const update = encoded(encodeStateAsUpdate(writer))
  expect((await ask("ada", "sync", { vector, update })).status).toBe(200)
  expect(sql.query).toHaveBeenCalledWith(expect.stringContaining("FOR UPDATE"), [pageId])
  expect(sql.query).toHaveBeenCalledWith("COMMIT")
  sql.query.mockClear()
  const result = (await (await ask("grace", "sync", { vector })).json()) as { canWrite: boolean; update: string }
  expect(result.canWrite).toBe(false)
  const reader = new Doc()
  applyUpdate(reader, Buffer.from(result.update, "base64"))
  expect(reader.getText("note").toString()).toBe("An edit")
  expect(sql.query).not.toHaveBeenCalledWith("BEGIN")
})

it("rechecks access on each request, including when a reader submits an edit", async () => {
  const ask = request()
  expect((await ask("grace", "sync", { vector, update: "AAA=" })).status).toBe(404)
  expect((await ask("other", "sync", { vector })).status).toBe(404)
  expect((await ask("ada", "sync", { vector: "!" })).status).toBe(400)
  expect(sql.query).not.toHaveBeenCalled()
})

it("rolls back invalid Yjs updates and releases the database connection after errors", async () => {
  await expect(documents.sync(pageId, vector, "/w==")).rejects.toMatchObject({ code: "INVALID_INPUT" })
  expect(sql.query).toHaveBeenLastCalledWith("ROLLBACK")
  sql.query.mockResolvedValueOnce({ rows: [] })
  await expect(documents.outline(pageId)).rejects.toMatchObject({ code: "NOT_FOUND" })
  expect(sql.release).toHaveBeenCalledTimes(2)
})
