import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import test from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { createCollaborationClient } from "@better-apps/collaboration/client"
import { roomHost, serverDocuments } from "@better-apps/collaboration/server"
import { documentOf, text, map, array, richText } from "@better-apps/collaboration/yjs"
import * as Y from "yjs"
const origins = (process.env.COLLAB_URLS ?? process.env.COLLAB_URL ?? "http://127.0.0.1:8091").split(",")
const [origin] = origins
const hosts = origins.map((address, index) =>
  roomHost({
    origin: address,
    socketOrigin: origins[(index + 1) % origins.length],
    secret: process.env.COLLAB_SECRET,
    deployment: "integration"
  })
)
const [host] = hosts
let gateway = 0
const admission = () => hosts[gateway++ % hosts.length]

test("scaling recommendations require private credentials and include every gateway", async () => {
  for (const base of origins) {
    assert.equal((await fetch(base + "/scaling")).status, 401)
    const res = await fetch(base + "/scaling", { headers: { authorization: "Bearer " + process.env.COLLAB_SECRET } })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("cache-control"), "no-store")
    const report = await res.json()
    assert.equal(report.currentReplicas, origins.length)
    assert.equal(report.samples.length, origins.length)
    assert.ok(report.desiredReplicas >= report.rules.minReplicas)
  }
})
test("room addresses, conditional deletion, fences and one-use tickets", { timeout: 15000 }, async () => {
  const key = JSON.stringify(["integration", "org", "page", crypto.randomUUID()])
  const resource = "/rooms/" + createHash("sha256").update(key).digest("hex")
  const headers = { authorization: "Bearer " + process.env.COLLAB_SECRET }
  const put = (suffix, body) =>
    fetch(origin + resource + suffix, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body)
    })
  const read = (suffix = "") => fetch(origin + resource + suffix, { headers })
  const remove = (suffix, tag) =>
    fetch(origin + resource + suffix, {
      method: "DELETE",
      headers: { ...headers, ...(tag ? { "if-match": tag } : {}) }
    })
  assert.equal((await fetch(origin + resource)).status, 401)
  assert.equal((await read()).status, 404)
  assert.equal((await read()).status, 404)
  const created = await put("", { key })
  assert.equal(created.status, 201)
  assert.equal(created.headers.get("location"), resource)
  assert.equal(created.headers.get("cache-control"), "no-store")
  const guard = await created.json()
  const same = await put("", { key })
  assert.equal(same.status, 200)
  assert.deepEqual(await same.json(), guard)
  const response = await fetch(origin + resource + "/tickets", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      guard,
      actor: "visitor",
      name: "",
      person: "viewer",
      edit: false,
      tab: "first",
      presence: 1,
      schema: [],
      ttl: 60000
    })
  })
  assert.equal(response.status, 201)
  const { ticket } = await response.json()
  const connect = (base) =>
    new WebSocket(base.replace(/^http/, "ws") + resource + "/connections", [
      "better-apps-collaboration",
      "ticket." + ticket
    ])
  const socket = connect(origins.at(-1))
  await once(socket, "message")
  const closed = once(socket, "close")
  await once(connect(origin), "error")
  const pending = { guard, operation: crypto.randomUUID() }
  const fence = await put("/fence", pending)
  assert.equal(fence.status, 201)
  await closed
  const tag = fence.headers.get("etag")
  assert.equal(tag, '"' + pending.operation + '"')
  assert.equal((await put("/fence", pending)).status, 200)
  assert.deepEqual(await (await read("/fence")).json(), pending)
  assert.equal((await read()).headers.get("etag"), tag)
  assert.equal((await put("/fence", { guard, operation: crypto.randomUUID() })).status, 409)
  assert.equal((await remove("")).status, 428)
  assert.equal((await remove("", '"wrong"')).status, 412)
  assert.equal((await remove("/fence", tag)).status, 204)
  assert.equal((await remove("", tag)).status, 412)
  const fresh = await (await put("", { key })).json()
  assert.equal(fresh.epoch, guard.epoch + 1)
  assert.equal(fresh.generation, guard.generation)
  const last = await put("/fence", { guard: fresh, operation: crypto.randomUUID() })
  assert.equal((await remove("", last.headers.get("etag"))).status, 204)
  assert.equal((await read()).status, 404)
})

test("two editors, a reader and a trusted job share a recoverable document", { timeout: 30000 }, async (t) => {
  const ref = { subjectType: "page", subjectId: crypto.randomUUID(), organizationId: "org" }
  const fields = { title: text(), properties: map(), blocks: array(), content: richText() }
  const rules = {
    presence: { cursors: true, typing: true, selections: true, metadata: true },
    sharedFields: fields,
    validateMetadata: (_, v) => v.color === "blue",
    document: {
      initialize(_, f) {
        f.title.insert(0, "Ship today.")
        f.content.insert(0, [{ kind: "element", name: "paragraph", children: [{ kind: "text", text: "Ship today." }] }])
      }
    }
  }
  const clients = []
  t.after(() => clients.forEach((client) => client.dispose()))
  await Promise.all(
    hosts.map(async (gatewayHost) => {
      const policy = gatewayHost.validate({
        page: {
          validateMetadata: rules.validateMetadata,
          document: { validate: (r, data) => r.subjectId === ref.subjectId && data.length > 0 }
        }
      })
      t.after(() => policy.close())
      await once(policy, "open")
    })
  )
  rules.document.validate = () => true
  const until = async (fn) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) {
        return
      }
      await sleep(25)
    }
    throw new Error("condition timeout")
  }
  function user(actor, edit = true) {
    const client = createCollaborationClient({
      subjects: { page: rules },
      connect: async ({ tab }) =>
        admission().issue(ref, await host.guard(ref), rules, { actor, tab, edit, observer: !edit, name: actor })
    })
    clients.push(client)
    const r = client.record(ref)
    const doc = documentOf(r)
    const close = r.open()
    return { r, doc, close }
  }
  const a = user("ada"),
    b = user("ben"),
    c = user("reader", false)
  await Promise.all([a, b, c].map((u) => u.doc.ready()))
  await until(() => a.r.snapshot().others.length === 2)
  assert.equal(a.doc.read("title").value, "Ship today.")
  assert.throws(() => c.r.update({ typing: true }), /disabled/)
  assert.throws(() => c.doc.transact(({ title }) => title.insert(0, "bad")))
  a.r.update({ typing: true, selection: { from: 1, to: 2 }, metadata: { color: "blue" } })
  await until(() => b.r.snapshot().others.some((p) => p.state.metadata?.color === "blue"))
  a.r.update({ metadata: { color: "denied" } })
  a.r.move({ x: 0.5, y: 0.25, target: "block", width: 550, height: 300, at: 20, since: 12 })
  await until(() => b.r.snapshot().others.some((p) => p.state.typing && p.cursor?.x === 0.5))
  a.r.move({ x: 0.6, y: 0.4, target: "block", width: 550, height: 300, at: 240, since: 12 })
  await until(() => b.r.snapshot().others.some((p) => p.cursor?.x === 0.6))
  assert.ok(!b.r.snapshot().others.some((p) => p.state.metadata?.color === "denied"))
  const spectator = user("spectator", false)
  await spectator.doc.ready()
  await until(() => spectator.r.snapshot().others.some((p) => p.cursor?.x === 0.6))
  spectator.close()
  function paragraph(content) {
    return content.get(0).get(0)
  }
  a.doc.transact(({ title, content, properties }) => {
    title.insert(5, "it ")
    paragraph(content).insert(5, "it ")
    properties.set("author", "Ada")
  })
  b.doc.transact(({ title, content, blocks }) => {
    title.insert(10, " at noon")
    paragraph(content).insert(10, " at noon")
    blocks.insert(0, [{ id: 123 }])
  })
  await Promise.all([a.doc.flush(), b.doc.flush()])
  await until(() => c.doc.status().confirmed.revision === 2n)
  for (const u of [a, b, c]) {
    assert.equal(u.doc.read("title").value, "Ship it today at noon.")
  }
  a.r.reconnect()
  a.doc.transact(({ title }) => title.insert(title.length, " OK"))
  b.doc.transact(({ title }) => title.delete(8, 6))
  await Promise.all([a.doc.flush(), b.doc.flush()])
  await until(() => c.doc.read("title").value === "Ship it at noon. OK")
  assert.equal(a.doc.undo(), true)
  await a.doc.flush()
  assert.equal(a.doc.redo(), true)
  await a.doc.flush()
  const server = serverDocuments({
    fields,
    admit: async () =>
      admission().issue(
        ref,
        await host.guard(ref),
        { ...rules, presence: undefined },
        { actor: "bot", tab: "bot", edit: true }
      )
  })
  const prepared = await server.prepare(({ properties }) => properties.set("stage", "reviewed"))
  const receipt = await server.commit(prepared)
  assert.deepEqual(await server.commit(prepared), receipt)
  assert.equal(receipt.revision, 7n)
  await until(() => b.doc.entry("properties", "stage").value === "reviewed")
  const stored = await server.read()
  const check = new Y.Doc()
  Y.applyUpdate(check, stored.bytes)
  assert.equal(check.getText("title").toString(), "Ship it at noon. OK")
  assert.equal(check.getXmlFragment("content").toString(), "<paragraph>Ship it today at noon.</paragraph>")
  assert.equal(stored.revision, 7n)
  check.destroy()
  for (const client of clients) {
    client.dispose()
  }
  assert.equal(await host.pendingFence(ref), null)
  const pending = await host.fence(ref)
  assert.deepEqual(await host.pendingFence(ref), pending)
  await host.finish(pending)
  const fresh = user("fresh")
  await fresh.doc.ready()
  assert.equal(fresh.doc.read("title").value, "Ship it at noon. OK")
  for (const client of clients) {
    client.dispose()
  }
  const deleted = await host.fence(ref)
  await host.finish(deleted, true)
  await assert.rejects(host.guard(ref), /404/)
})

test(
  "a checkpoint plus its tail restores concurrent writers without crossing tenants",
  { timeout: 45000 },
  async (t) => {
    const ref = { subjectType: "draft", subjectId: crypto.randomUUID(), organizationId: "alpha" }
    const fields = { body: text(), props: map(), items: array() }
    const rules = { sharedFields: fields }
    function editor(actor) {
      const c = createCollaborationClient({
        subjects: { draft: rules },
        connect: async ({ tab }) => admission().issue(ref, await host.guard(ref), rules, { actor, tab, edit: true })
      })
      t.after(() => c.dispose())
      const room = c.record(ref)
      const doc = documentOf(room)
      room.open()
      return { doc, c }
    }
    const ada = editor("ada"),
      ben = editor("ben")
    await Promise.all([ada.doc.ready(), ben.doc.ready()])
    for (let i = 0; i < 132; i++) {
      for (const [person, { doc }] of [
        ["ada", ada],
        ["ben", ben]
      ]) {
        doc.transact(({ body, props, items }) => {
          body.insert(0, person === "ada" ? "😊" : "e\u0301")
          props.set("shared", person)
          props.set(person, i)
          items.insert(0, [{ person, i }])
        })
      }
      await Promise.all([ada.doc.flush(), ben.doc.flush()])
    }
    const view = (r) =>
      serverDocuments({
        fields,
        admit: async () => admission().issue(r, await host.guard(r), rules, { actor: "read", tab: "job", edit: false })
      })
    const other = { ...ref, organizationId: "beta" }
    assert.equal((await view(other).read()).revision, 0n)
    const snapshot = await view(ref).read()
    assert.equal(snapshot.revision, 264n)
    const before = new Y.Doc()
    Y.applyUpdate(before, snapshot.bytes)
    assert.equal(before.getText("body").length, 528)
    assert.equal(before.getArray("items").length, 264)
    assert.equal(before.getMap("props").get("ada"), 131)
    assert.equal(before.getMap("props").get("ben"), 131)
    ada.c.dispose()
    ben.c.dispose()
    await host.finish(await host.fence(ref))
    const restored = await view(ref).read()
    assert.equal(restored.generation, snapshot.generation)
    assert.equal(restored.revision, 264n)
    const after = new Y.Doc()
    Y.applyUpdate(after, restored.bytes)
    assert.equal(after.getText("body").toString(), before.getText("body").toString())
    assert.deepEqual(after.getMap("props").toJSON(), before.getMap("props").toJSON())
    assert.deepEqual(after.getArray("items").toJSON(), before.getArray("items").toJSON())
    before.destroy()
    after.destroy()
    const next = editor("carol")
    await next.doc.ready()
    next.doc.transact(({ body }) => body.insert(0, "Fresh"))
    assert.equal((await next.doc.flush()).revision, 265n)
    next.c.dispose()
    for (const key of [ref, other]) {
      await host.finish(await host.fence(key), true)
    }
  }
)

// Each subject is unique so a failure cannot affect another test on the same cluster.
function scenario(t, rules, gateways = hosts) {
  const ref = { subjectType: "page", subjectId: crypto.randomUUID(), organizationId: "team" }
  const open = (actor, permissions = {}, socket, subject = ref) => {
    const client = createCollaborationClient({
      subjects: { page: rules },
      socket,
      connect: async ({ tab }) => {
        const gatewayHost = gateways[gateway++ % gateways.length]
        return gatewayHost.issue(subject, await host.guard(subject), rules, {
          actor,
          name: actor,
          tab,
          edit: true,
          ...permissions
        })
      }
    })
    t.after(() => client.dispose())
    const room = client.record(subject)
    const doc = documentOf(room)
    room.open()
    return { room, doc, client }
  }
  return {
    ref,
    open,
    async remove(key = ref) {
      await host.finish(await host.fence(key), true)
    }
  }
}
async function until(check) {
  for (let i = 0; i < 300; i++) {
    if (check()) {
      return
    }
    await sleep(20)
  }
  assert.fail("The room did not reach the expected state.")
}
const point = { x: 0.5, y: 0.2, target: "title", width: 200, height: 100, at: 5, since: 0 }
test("guests watch privately and connection limits only pause selected signals", { timeout: 30000 }, async (t) => {
  const palette = ["teal", "rose", "blue"]
  const gateways = origins.map((origin) =>
    roomHost({ origin, secret: process.env.COLLAB_SECRET, deployment: "integration", colors: palette })
  )
  const { ref, open, remove } = scenario(
    t,
    {
      presence: {
        cursors: { maxConnections: 2 },
        typing: { maxConnections: 2 },
        selections: { maxConnections: 2 },
        metadata: true
      },
      sharedFields: { title: text() }
    },
    gateways
  )
  const writer = open("writer")
  await writer.doc.ready()
  writer.room.move(point)
  const guest = open("guest", { hidden: true })
  await guest.doc.ready()
  const seen = (participant, name = "writer") => participant.room.snapshot().others.find((p) => p.name === name)
  await until(() => seen(guest)?.cursor?.x === 0.5)
  assert.deepEqual(writer.room.snapshot().others, [])
  assert.throws(() => guest.room.move(point), /disabled/)
  assert.throws(() => guest.doc.transact(({ title }) => title.insert(0, "bad")))
  const reader = open("reader", { edit: false, observer: true })
  await reader.doc.ready()
  await until(() => seen(reader)?.cursor?.x === 0.5)
  assert.deepEqual(
    reader.room.snapshot().others.map((p) => p.name),
    ["writer"]
  )
  const color = writer.room.snapshot().color
  assert.ok(palette.includes(color))
  assert.equal(seen(reader).color, color)
  const second = { ...ref, subjectId: crypto.randomUUID() }
  const same = open("writer", {}, undefined, second)
  const witness = open("witness", {}, undefined, second)
  await Promise.all([same.doc.ready(), witness.doc.ready()])
  await until(() => seen(witness))
  assert.equal(seen(witness).color, color)
  assert.notEqual(seen(witness).person, seen(reader).person)
  writer.room.update({ typing: true, selection: { from: 2 }, metadata: { page: 1 } })
  await until(() => seen(reader)?.state.typing)
  const extra = open("extra")
  await extra.doc.ready()
  await until(() => seen(reader)?.cursor === null && seen(extra))
  assert.deepEqual(seen(reader).state, { metadata: { page: 1 } })
  assert.equal(seen(extra).cursor, null)
  writer.room.move({ ...point, x: 0.8 })
  writer.room.update({ typing: true, selection: { from: 5 }, metadata: { page: 2 } })
  writer.doc.transact(({ title }) => title.insert(0, "still editing"))
  await writer.doc.flush()
  await until(() => seen(extra)?.state.metadata?.page === 2 && guest.doc.status().confirmed?.revision === 1n)
  assert.deepEqual(seen(extra).state, { metadata: { page: 2 } })
  assert.equal(seen(extra).cursor, null)
  extra.client.dispose()
  await until(() => seen(reader)?.cursor?.x === 0.8 && seen(reader)?.state.selection?.from === 5)
  guest.client.dispose()
  assert.deepEqual(
    writer.room.snapshot().others.map((p) => p.name),
    ["reader"]
  )
  for (const user of [writer, reader, same, witness]) {
    user.client.dispose()
  }
  await remove()
  await remove(second)
})

test(
  "a dropped commit receipt and an interrupted document transfer recover exactly once",
  { timeout: 30000 },
  async (t) => {
    const { open, remove } = scenario(t, { sharedFields: { title: text() } })
    const interrupted = new Set()
    function socket(url, protocols) {
      const ws = new WebSocket(url, protocols)
      ws.addEventListener("message", (event) => {
        if (typeof event.data === "string") {
          return
        }
        const bytes = new Uint8Array(event.data)
        // Interrupt the first receipt and the first multi-frame baseline before the client can finish it.
        const tag = bytes[0]
        if ((tag === 68 || (tag === 65 && bytes.length === 65536)) && !interrupted.has(tag)) {
          interrupted.add(tag)
          event.stopImmediatePropagation()
          ws.close()
        }
      })
      return ws
    }
    const a = open("a", {}, socket)
    await a.doc.ready()
    const content = "hello ".repeat(12000)
    a.doc.transact(({ title }) => title.insert(0, content))
    a.doc.transact(({ title }) => title.insert(title.length, "end"))
    assert.equal((await a.doc.flush()).revision, 2n)
    a.client.dispose()
    const reader = open("reader", { edit: false }, socket)
    assert.equal((await reader.doc.ready()).revision, 2n)
    assert.equal(reader.doc.read("title").value, content + "end")
    assert.deepEqual(interrupted, new Set([68, 65]))
    reader.client.dispose()
    await remove()
  }
)

test(
  "revoking access during validation prevents the in-flight batch and its dependents from committing",
  { timeout: 30000 },
  async (t) => {
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    let suspended = false
    const rules = {
      sharedFields: { title: text() },
      document: {
        validate: async () => {
          if (suspended) {
            entered.resolve()
            await resume.promise
          }
          return true
        }
      }
    }
    for (const gatewayHost of hosts) {
      const validator = gatewayHost.validate({ page: rules })
      t.after(() => {
        resume.resolve()
        validator.close()
      })
      await once(validator, "open")
    }
    const { open, ref, remove } = scenario(t, rules)
    const actor = { edit: true }
    const writer = open("writer", actor)
    await writer.doc.ready()
    writer.doc.transact(({ title }) => title.insert(0, "accepted"))
    await writer.doc.flush()
    suspended = true
    writer.doc.transact(({ title }) => title.insert(0, "forbidden"))
    writer.doc.transact(({ title }) => title.insert(0, "dependent"))
    const pending = assert.rejects(writer.doc.flush(), (error) => error.problem === "denied")
    await entered.promise
    const fence = await host.fence(ref)
    actor.edit = false
    suspended = false
    resume.resolve()
    await host.finish(fence)
    await pending
    await until(() => writer.doc.status().state === "blocked" && writer.doc.status().confirmed?.revision === 1n)
    assert.equal(writer.doc.status().outcome.kind, "rejected")
    assert.equal(writer.doc.read("title").value, "accepted")
    assert.equal(writer.doc.status().pending, 2)
    assert.ok(writer.doc.recoverySnapshot())
    await writer.doc.discardPending()
    assert.equal(writer.doc.status().canEdit, false)
    assert.equal(writer.doc.status().pending, 0)
    const reader = open("other", { edit: false })
    assert.equal((await reader.doc.ready()).revision, 1n)
    assert.equal(reader.doc.read("title").value, "accepted")
    writer.client.dispose()
    reader.client.dispose()
    await remove()
  }
)

// Keep a protected suffix so the same comment must still resolve after edits and a reload.
for (const seed of [71, 803, 2027, 42, 19, 84, 208, 991, 117, 970, 141, 997]) {
  test(
    "concurrent document edits converge after reconnect, undo and reload, seed " + seed,
    { timeout: 60000 },
    async (t) => {
      let random = seed
      function pick(limit) {
        random = (random * 1664525 + 1013904223) % 4294967296
        return Math.floor((random / 4294967296) * limit)
      }
      const fields = { title: text(), content: richText(), props: map(), blocks: array() }
      const { open, ref, remove } = scenario(t, {
        sharedFields: fields,
        document: {
          initialize(_, f) {
            f.content.insert(0, [
              { kind: "element", name: "paragraph", children: [{ kind: "text", text: "Intro target" }] }
            ])
          }
        }
      })
      const writers = ["ada", "ben", "chen"].map((actor) => open(actor))
      await Promise.all(writers.map((w) => w.doc.ready()))
      const a = writers[0]
      const decode = (bytes) => {
        const doc = new Y.Doc()
        Y.applyUpdate(doc, bytes)
        return doc
      }
      const initial = decode(a.doc.snapshot())
      const line = (doc) => doc.getXmlFragment("content").get(0).get(0)
      const anchor = Y.createRelativePositionFromTypeIndex(line(initial), 6)
      initial.destroy()
      function inspect(bytes) {
        const copy = decode(bytes)
        const xml = line(copy)
        const pos = Y.createAbsolutePositionFromRelativePosition(anchor, copy)
        assert.equal(pos?.type, xml)
        const delta = xml.toDelta()
        assert.equal(
          delta
            .map((part) => part.insert)
            .join("")
            .slice(pos.index),
          "target"
        )
        const content = {
          title: copy.getText("title").toString(),
          blocks: copy.getArray("blocks").toJSON(),
          props: copy.getMap("props").toJSON(),
          attributes: copy.getXmlFragment("content").get(0).getAttributes(),
          // Replicas can split adjacent equally formatted runs differently. Compare every
          // character and its complete mark set so a missing or shifted mark fails.
          characters: delta.flatMap(({ insert, attributes }) => Array.from(insert, (char) => ({ char, attributes })))
        }
        copy.destroy()
        return content
      }
      const settle = async () => {
        const saved = await Promise.all(writers.map((w) => w.doc.flush()))
        const revision = saved.reduce((max, s) => (s.revision > max ? s.revision : max), 0n)
        await until(() => writers.every((w) => w.doc.status().confirmed?.revision === revision))
        const state = inspect(a.doc.snapshot())
        for (const w of writers.slice(1)) {
          assert.deepEqual(inspect(w.doc.snapshot()), state)
        }
        return { revision, state }
      }
      for (let round = 0; round < 18; round++) {
        if (round % 5 === 2) {
          writers[pick(3)].room.reconnect()
        }
        const order = [...writers]
        while (order.length) {
          const [w] = order.splice(pick(order.length), 1)
          const token = String.fromCharCode(65 + pick(26))
          const stamp = [round, writers.indexOf(w)]
          w.doc.transact(({ title, content, props, blocks }) => {
            const p = content.get(0)
            const text = p.get(0)
            const length = text.length - 6
            const index = pick(length + 1)
            if (index < length && pick(2)) {
              text.delete(index, 1)
            } else {
              text.insert(index, token)
            }
            if (text.length > 6) {
              text.format(pick(text.length - 6), 1, { bold: pick(2) ? true : null })
            }
            p.setAttribute("writer", token)
            props.set("conflict", stamp)
            if (pick(2)) {
              props.set(token, { stamp })
            } else {
              props.delete(token)
            }
            if (blocks.length && pick(3) === 0) {
              blocks.delete(pick(blocks.length), 1)
            } else {
              blocks.insert(pick(blocks.length + 1), [{ stamp }])
            }
            if (title.length && pick(2)) {
              title.delete(pick(title.length), 1)
            } else {
              title.insert(pick(title.length + 1), token)
            }
          })
        }
        await settle()
        if (round % 6 === 3) {
          const undoer = writers[pick(3)].doc
          assert.equal(undoer.undo(), true)
          await settle()
          assert.equal(undoer.redo(), true)
          await settle()
        }
      }
      const { state, revision } = await settle()
      for (const w of writers) {
        w.client.dispose()
      }
      await host.finish(await host.fence(ref))
      const server = serverDocuments({
        fields,
        admit: async () =>
          admission().issue(
            ref,
            await host.guard(ref),
            { sharedFields: fields },
            { actor: "job", tab: "read", edit: false }
          )
      })
      const stored = await server.read()
      assert.equal(stored.revision, revision)
      assert.deepEqual(inspect(stored.bytes), state)
      const fresh = open("fresh")
      await fresh.doc.ready()
      assert.deepEqual(inspect(fresh.doc.snapshot()), state)
      fresh.doc.transact(({ title }) => title.insert(0, "next"))
      assert.equal((await fresh.doc.flush()).revision, revision + 1n)
      assert.equal(fresh.doc.read("title").value, "next" + state.title)
      fresh.client.dispose()
      await remove()
    }
  )
}
