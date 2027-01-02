import { createTestApp } from "@better-apps/testing"
import { defineFeature } from "better-apps"
import { afterEach, expect, it, vi } from "vite-plus/test"
import * as Y from "yjs"
import { collaboration, roomHost } from "./index.js"
import { serverDocuments } from "./server.js"
import { counter, frames, join, num, receiver, tags } from "./wire.js"

const options = { origin: "https://rooms.test", secret: "a".repeat(40), deployment: "test" }
const ref = { subjectId: "one", subjectType: "page", organizationId: "org" }
const generation = "ab".repeat(16)
const fields = { title: "text" } as const
function control() {
  const calls: unknown[] = []
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toMatch(/^https:\/\/rooms\.test\/rooms\/[a-f0-9]{64}(?:\/(?:tickets|fence))?$/)
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + options.secret)
    const req = init.body ? JSON.parse(String(init.body)) : undefined
    const grant = init.method === "POST" ? req : undefined
    const tag = new Headers(init.headers).get("if-match")
    calls.push({ url, method: init.method, grant, req, tag })
    if (init.method === "DELETE") {
      return new Response(null, { status: 204 })
    }
    return Response.json(grant ? { ticket: "once" } : { key: req.key, generation, epoch: 1 })
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())
it("issues tickets from subject and identity policies, ignoring caller claims", async () => {
  const calls = control()
  const host = roomHost(options)
  const { app, identity } = createTestApp({
    subjects: { page: { getOrgId: () => "org", canView: ({ actor }) => actor.orgId === "org" } },
    features: [
      collaboration({
        host,
        subjects: {
          page: {
            presence: true,
            sharedFields: fields,
            document: { initialize: (_, f) => f.title.insert(0, "ok") },
            canEdit: ({ actor }) => actor.userId === "ada"
          }
        }
      })
    ],
    users: ["ada", "ben", "eve"].map((id) => ({
      id,
      name: id.toUpperCase(),
      orgId: id === "eve" ? "other" : "org",
      roles: []
    }))
  })
  const ask = (id?: string, extra = {}) =>
    app.handler(
      new Request("https://app.test/api/apps/collaboration/subjects/page/one/tickets", {
        method: "POST",
        headers: { "content-type": "application/json", ...(id ? identity.headers(id) : {}) },
        body: JSON.stringify({ tab: "tab", ...extra })
      })
    )
  expect((await ask("ada", { actor: "eve" })).ok).toBe(false)
  expect((await ask("eve")).ok).toBe(false)
  expect((await ask()).ok).toBe(false)
  expect(calls).not.toContainEqual(expect.objectContaining({ method: "POST" }))
  const response = await ask("ada")
  expect(await response.json()).toMatchObject({
    url: expect.stringMatching(/^wss:\/\/rooms\.test\/rooms\/[0-9a-f]{64}\/connections$/),
    ticket: "once"
  })
  expect(calls.at(-1)).toMatchObject({
    grant: {
      edit: true,
      actor: "user:ada",
      name: "ADA",
      person: expect.stringMatching(/^[0-9a-f]{32}$/),
      guard: { key: JSON.stringify(["test", "org", "page", "one"]) }
    }
  })
  expect((await ask("ben")).ok).toBe(true)
  expect(calls.at(-1)).toMatchObject({ grant: { edit: false, actor: "user:ben" } })
})
it("keeps anonymous members and shared-link guests hidden even when members can edit", async () => {
  const calls = control()
  const host = roomHost({ ...options, colors: ["teal"] })
  const shares = defineFeature({
    id: "shares",
    grants: {
      getShares: (checks) =>
        checks.map(({ request }) =>
          request.headers.has("x-share") ? [{ metadata: { guests: true }, person: null }] : []
        )
    }
  })
  const { app, identity } = createTestApp({
    subjects: { page: { getOrgId: () => "org", canView: ({ actor }) => actor.orgId === "org" } },
    users: [
      { id: "visitor", name: "Outside", orgId: "other", roles: [] },
      { id: "anon", name: "Anonymous", orgId: "org", roles: [], anonymous: true }
    ],
    features: [
      shares,
      collaboration({
        host,
        subjects: {
          page: {
            presence: true,
            sharedFields: fields,
            canEdit: () => true,
            canJoinWhenShared: ({ share }) => share.metadata?.guests === true
          }
        }
      })
    ]
  })
  for (const headers of [
    { cookie: "better-apps-guest=" + "a".repeat(64) },
    identity.headers("visitor"),
    identity.headers("anon")
  ]) {
    const res = await app.handler(
      new Request("https://app.test/api/apps/collaboration/subjects/page/one/tickets", {
        method: "POST",
        headers: { "content-type": "application/json", "x-share": "yes", ...headers },
        body: JSON.stringify({ tab: "one" })
      })
    )
    expect(res.status).toBe(200)
    expect(calls.at(-1)).toMatchObject({ grant: { observer: true, hidden: true, name: "", edit: false } })
  }
})
it("only grants hidden readers observation and keeps policy out of browser requests", async () => {
  const calls = control()
  expect(() => roomHost({ ...options, colors: ["url(unsafe)"] })).toThrow("color token")
  const host = roomHost({ ...options, colors: ["teal"] })
  const rules = { presence: { typing: { maxConnections: 50 }, cursors: { maxConnections: 25 } }, sharedFields: fields }
  const checked = await host.guard(ref)
  const who = { actor: "guest", name: "Guest", tab: "mine", edit: true }
  await host.issue(ref, checked, rules, { ...who, hidden: true })
  expect(calls.at(-1)).toMatchObject({
    grant: { hidden: true, observer: true, name: "", edit: false, limits: [25, 50, 0, 0] }
  })
  await host.issue(ref, checked, rules, { ...who, edit: false, observer: true })
  expect(calls.at(-1)).toMatchObject({ grant: { hidden: false, observer: true, name: "Guest", color: "teal" } })
})
it("scopes guards, explicit deletion and policy decisions to the record", async () => {
  expect(() => roomHost({ ...options, origin: "http://rooms.test" })).toThrow("HTTPS")
  expect(() => roomHost({ ...options, secret: "weak" })).toThrow("configuration")
  const host = roomHost(options)
  const calls = control()
  const checked = await host.guard(ref)
  const who = { actor: "ada", tab: "mine", edit: true }
  await expect(host.issue({ ...ref, subjectId: "two" }, checked, { presence: true }, who)).rejects.toThrow("changed")
  await host.issue(
    ref,
    checked,
    { sharedFields: fields, document: { initialize: (_, f) => f.title.insert(0, "ok") } },
    who
  )
  expect(calls.at(-1)).toMatchObject({ grant: { seed: expect.arrayContaining([111, 107]), presence: 0 } })
  const pending = await host.fence(ref)
  await host.finish(pending, true)
  expect(calls.slice(-2)).toEqual([
    expect.objectContaining({ url: expect.stringMatching(/\/fence$/), method: "PUT", req: pending }),
    expect.objectContaining({
      url: expect.stringMatching(/\/rooms\/[a-f0-9]{64}$/),
      method: "DELETE",
      tag: '"' + pending.operation + '"'
    })
  ])
  const send = vi.fn<(msg: string) => void>(),
    close = vi.fn<() => void>()
  vi.stubGlobal(
    "WebSocket",
    class {
      send = send
      close = close
    }
  )
  const policy = host.validate({
    page: { document: { validate: (record, candidate) => record.subjectId === "one" && candidate.length > 1 } }
  })
  const key = new TextEncoder().encode(checked.key)
  const query = (bytes: Uint8Array) => policy.onmessage!(new MessageEvent("message", { data: bytes.buffer }))
  await query(join(num(key.length), key, Uint8Array.of(0, 1, 2)))
  await query(join(num(key.length), key))
  expect(send.mock.calls).toEqual([["allow"], ["deny"]])
  await query(new Uint8Array())
  expect(close).toHaveBeenCalledOnce()
  vi.stubGlobal("fetch", async () => new Response("", { status: 403 }))
  await expect(host.guard(ref)).rejects.toThrow("403")
})
it("prepares one immutable operation and reuses its exact identity on retry", async () => {
  const updates: Uint8Array[] = []
  vi.stubGlobal(
    "WebSocket",
    class {
      onmessage?: (e: { data: unknown }) => void
      receive = receiver(generation)
      constructor() {
        this.emit(JSON.stringify({ type: "welcome", generation }))
      }
      emit(data: unknown) {
        queueMicrotask(() => this.onmessage?.({ data }))
      }
      close() {
        this.onmessage = undefined
      }
      send(bytes: Uint8Array) {
        const msg = this.receive(bytes)!
        const open = msg.tag === tags.open
        if (!open) {
          updates.push(msg.body)
        }
        const body = open
          ? join(Uint8Array.of(0), counter(0n), new Uint8Array(16), counter(1000n), Uint8Array.of(0, 0))
          : join(msg.body.slice(0, 24), counter(1n))
        for (const frame of frames({ tag: open ? tags.base : tags.saved, body }, generation)) {
          this.emit(frame.buffer)
        }
      }
    }
  )
  const server = serverDocuments({ fields, admit: async () => ({ ticket: "one", url: "ws://localhost" }) })
  expect(await server.read()).toMatchObject({ generation, revision: 0n })
  expect(await server.prepare(() => undefined)).toBeNull()
  const change = (await server.prepare(({ title }) => title.insert(0, "ready")))!
  expect(await server.commit(change)).toEqual({ generation, revision: 1n })
  await server.commit(change)
  expect(updates).toHaveLength(2)
  expect(updates[0]).toEqual(updates[1])
  const restored = new Y.Doc()
  Y.applyUpdate(restored, updates[1]!.slice(24))
  expect(restored.getText("title").toString()).toBe("ready")
  restored.destroy()
  await expect(server.commit({ ...change, generation: "ff".repeat(16) })).rejects.toMatchObject({
    problem: "generation"
  })
  await expect(server.commit({ ...change, sequence: 2n })).rejects.toMatchObject({ problem: "invalid" })
})
