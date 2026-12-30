import { describe, expect, it } from "vite-plus/test"
import { add, encryptionKey, hours, minutes, setup, start, stopTheClock, travel, type UserId } from "../test/app.js"
import { fromGithub, fromShopify, fromStandard, shopifySecret, standardSecret, stripeSecret } from "../test/senders.js"
import type { WebhookConnection, WebhooksOptions } from "./index.js"
import { github, shopify, standardWebhooks, stripe } from "./sources.js"

stopTheClock()

const handle = () => undefined

const sources = {
  /** The app's own. */
  stripe: stripe({ secret: stripeSecret, handle }),
  /** Its sender shows a secret. */
  shops: shopify({ connections: true, events: ["orders/create", "orders/paid"], handle }),
  /** Its sender asks for one. */
  code: github({ connections: true, handle }),
  other: standardWebhooks({ connections: true, handle })
}

const open = (
  options: Omit<Partial<WebhooksOptions<undefined, never, typeof sources, readonly []>>, "sources"> = {},
  extra: Parameters<typeof setup>[1] = {}
) => setup({ sources, ...options }, extra)

type App = ReturnType<typeof open>

/** Connects a shop as an organization's owner, with its secret. */
async function connect(t: App, { userId = "alex", secret = shopifySecret }: { userId?: UserId; secret?: string } = {}) {
  const { connection } = await t.api.createConnection({ source: "shops", secret }, t.as(userId))
  return connection
}

const reads = (t: App, connectionId: string, userId: UserId) =>
  t.api.getConnection({ connectionId }, t.as(userId)).then(({ connection }) => connection)

/** As an event has it, where each date is text. */
const asText = (connection: WebhookConnection) => ({
  ...connection,
  createdAt: connection.createdAt.toISOString(),
  updatedAt: connection.updatedAt.toISOString()
})

describe("connecting a system", () => {
  it("gives an address first, for a sender that then shows a secret", async () => {
    const t = open()
    const { connection, secret } = await t.api.createConnection(
      { source: "shops", description: "Our shop in Oslo" },
      t.as("alex")
    )
    expect(secret).toBeNull()
    expect(connection).toEqual({
      id: expect.any(String),
      orgId: "acme",
      source: "shops",
      path: `/api/apps/webhooks/connections/${connection.id}/received-events`,
      description: "Our shop in Oslo",
      hasSecret: false,
      lastReceivedAt: null,
      lastRefusedAt: null,
      lastRefusal: null,
      createdBy: "alex",
      createdAt: start,
      updatedAt: start
    })
    expect((await t.postTo(connection.path, fromShopify())).status).toBe(401)

    const connectionId = connection.id
    const added = await t.api.addConnectionSecret({ connectionId, secret: ` ${shopifySecret}\n` }, t.as("alex"))
    expect(added.secret).toEqual({
      id: expect.any(String),
      connectionId,
      createdAt: start,
      expiresAt: null,
      value: shopifySecret
    })
    expect((await t.postTo(connection.path, fromShopify())).status).toBe(200)
    await t.settle()
    expect((await reads(t, connectionId, "alex")).hasSecret).toBe(true)
    expect(t.events().map(({ type, data }) => [type, (data as { changed?: string[] }).changed])).toEqual([
      ["connection.created", undefined],
      ["connection.updated", ["secret"]]
    ])
    const stored = JSON.stringify(await t.secretRows())
    expect(stored).not.toContain(shopifySecret)
  })

  it("makes the secret for a sender that asks for one, and shows it once", async () => {
    const t = open()
    const { connection, secret } = await t.api.createConnection({ source: "code" }, t.as("alex"))
    expect(secret?.value).toMatch(/^whsec_/)
    expect(connection.hasSecret).toBe(true)
    expect((await t.postTo(connection.path, fromGithub({ secret: secret!.value }))).status).toBe(200)

    const next = await t.api.addConnectionSecret({ connectionId: connection.id }, t.as("alex"))
    expect(next.secret.value).toMatch(/^whsec_/)
    expect(next.secret.value).not.toBe(secret?.value)
    const listed = await t.api.listConnectionSecrets({ connectionId: connection.id }, t.as("alex"))
    expect(listed.secrets.map((each) => Object.keys(each))).toEqual([
      ["id", "connectionId", "createdAt", "expiresAt"],
      ["id", "connectionId", "createdAt", "expiresAt"]
    ])
  })

  it.each([
    ["other", "whsec_short", "This can't be the secret that the sender shows. Copy all of it again."],
    ["shops", "   ", "Paste the secret."],
    ["shops", "s".repeat(1001), expect.stringContaining("1000")],
    ["stripe", "whsec_1", "Choose a source that can be connected. `listSources` has their names."],
    ["shop", "shpss_1", "Choose a source that can be connected. `listSources` has their names."]
  ])("takes no %s with %o", async (source, secret, message) => {
    const t = open()
    await expect(t.api.createConnection({ source: source as "shops", secret }, t.as("alex"))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ message, path: [secret === "shpss_1" || secret === "whsec_1" ? "source" : "secret"] }]
    })
    expect(await t.connectionRows()).toEqual([])
  })

  it("needs the secret from a sender that shows one", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    await expect(t.api.addConnectionSecret({ connectionId }, t.as("alex"))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ message: "Paste the secret that the sender shows.", path: ["secret"] }]
    })
  })

  it("answers with 201 and where it is", async () => {
    const t = open()
    const made = await t.fetch("POST", "/connections", { body: { source: "other" }, userId: "alex" })
    const { connection } = (await made.json()) as { connection: { id: string } }
    expect([made.status, made.headers.get("location")]).toEqual([
      201,
      `/api/apps/webhooks/connections/${connection.id}`
    ])
    const added = await t.fetch("POST", `/connections/${connection.id}/secrets`, {
      body: { secret: standardSecret },
      userId: "alex"
    })
    const { secret } = (await added.json()) as { secret: { id: string } }
    expect([added.status, added.headers.get("location")]).toEqual([
      201,
      `/api/apps/webhooks/connections/${connection.id}/secrets/${secret.id}`
    ])
    const read = await t.fetch("GET", `/connections/${connection.id}/secrets/${secret.id}`, { userId: "alex" })
    expect(await read.json()).toEqual({
      secret: { id: secret.id, connectionId: connection.id, createdAt: start.toISOString(), expiresAt: null }
    })
    const path = `/api/apps/webhooks/connections/${connection.id}/received-events`
    expect((await t.postTo(path, fromStandard())).status).toBe(200)
  })

  it("stops at as many as an organization can have, apart from its destinations", async () => {
    const t = open({ maxPerOrg: 1 })
    await add(t)
    const { id: connectionId } = await connect(t)
    await expect(connect(t)).rejects.toMatchObject({
      code: "LIMIT_EXCEEDED",
      message: "An organization can have up to 1 webhook connection. Remove one to add another."
    })
    await connect(t, { userId: "gus" })
    await t.api.removeConnection({ connectionId }, t.as("alex"))
    expect((await connect(t)).orgId).toBe("acme")
  })

  it("can be done by server code, which says for whom", async () => {
    const t = open()
    await expect(t.api.createConnection({ source: "shops" })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    await expect(t.api.listConnections()).rejects.toMatchObject({ code: "INVALID_INPUT" })
    const { connection } = await t.api.createConnection({ source: "shops", orgId: "acme" })
    expect(connection).toMatchObject({ orgId: "acme", createdBy: null })
    expect((await t.api.listConnections({ orgId: "acme" })).connections).toEqual([connection])
    expect((await t.api.listConnections({ orgId: "globex" })).connections).toEqual([])
    for (const input of [
      { body: { source: "shops", orgId: "globex" }, method: "POST", path: "/connections" },
      { body: undefined, method: "GET", path: "/connections?orgId=globex" }
    ]) {
      const answer = await t.fetch(input.method, input.path, { body: input.body, userId: "alex" })
      expect(answer.status).toBe(400)
    }
  })
})

describe("an organization's connections", () => {
  it("are listed a page at a time, the oldest first unless asked otherwise", async () => {
    const t = open()
    const ids: string[] = []
    for (const source of ["shops", "code", "other"] as const) {
      ids.push((await t.api.createConnection({ source }, t.as("alex"))).connection.id)
      travel(1000)
    }
    await connect(t, { userId: "gus" })
    const first = await t.api.listConnections({ limit: 2 }, t.as("alex"))
    expect(first.connections.map(({ id, hasSecret }) => [id, hasSecret])).toEqual([
      [ids[0], false],
      [ids[1], true]
    ])
    const next = await t.api.listConnections({ limit: 2, cursor: first.cursor! }, t.as("alex"))
    expect([next.connections.map(({ id }) => id), next.cursor]).toEqual([[ids[2]], null])
    const newest = await t.api.listConnections({ direction: "desc" }, t.as("alex"))
    expect(newest.connections.map(({ id }) => id)).toEqual([...ids].reverse())
  })

  it("can have another description, or none, and the app hears of a change", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    travel(minutes(1))
    const change = async (description: string | null) =>
      (await t.api.updateConnection({ connectionId, description }, t.as("alex"))).connection
    const changed = await change("Oslo")
    expect(changed).toMatchObject({ description: "Oslo", updatedAt: new Date(), hasSecret: true })
    expect(await change("Oslo")).toEqual(changed)
    expect(await change(null)).toEqual(await reads(t, connectionId, "alex"))
    await t.settle()
    expect(t.events("connection.updated").map(({ data }) => data)).toEqual([
      { connection: asText(changed), changed: ["description"] },
      { connection: asText({ ...changed, description: null }), changed: ["description"] }
    ])
  })

  it("are only for whoever manages them", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    const secretId = (await t.secretRows())[0]!.id
    const calls = {
      list: async (options: object) => t.api.listConnections({}, options),
      create: async (options: object) => t.api.createConnection({ source: "shops" }, options),
      get: async (options: object) => t.api.getConnection({ connectionId }, options),
      update: async (options: object) => t.api.updateConnection({ connectionId, description: "Mine" }, options),
      remove: async (options: object) => t.api.removeConnection({ connectionId }, options),
      listSecrets: async (options: object) => t.api.listConnectionSecrets({ connectionId }, options),
      addSecret: async (options: object) => t.api.addConnectionSecret({ connectionId, secret: "mine" }, options),
      getSecret: async (options: object) => t.api.getConnectionSecret({ connectionId, secretId }, options),
      removeSecret: async (options: object) => t.api.removeConnectionSecret({ connectionId, secretId }, options),
      listEvents: async (options: object) => t.api.listConnectionEvents({ connectionId }, options)
    }
    const codesFor = async (options: object) =>
      Promise.all(
        Object.entries(calls).map(async ([name, call]) => [
          name,
          await call(options).then(
            () => "NONE",
            ({ code }: { code: string }) => code
          )
        ])
      )
    const names = Object.keys(calls)
    // Bob is in the organization, and manages nothing.
    expect(await codesFor(t.as("bob"))).toEqual(
      names.map((name) => [name, name === "list" || name === "create" ? "FORBIDDEN" : "NOT_FOUND"])
    )
    const others = names.filter((name) => name !== "list" && name !== "create")
    expect((await codesFor(t.as("gus"))).filter(([name]) => others.includes(name!))).toEqual(
      others.map((name) => [name, "NOT_FOUND"])
    )
    expect(await codesFor({ actor: null, request: new Request("https://app.test") })).toEqual(
      names.map((name) => [name, "UNAUTHENTICATED"])
    )
    expect(await reads(t, connectionId, "alex")).toMatchObject({ description: null })
    expect(await t.secretRows()).toHaveLength(1)
  })

  it.each(["description", "secret"] as const)(
    "say so when somebody removes one before its %s is saved",
    async (what) => {
      let before = async (): Promise<void> => undefined
      const t = open({}, { onQuery: async (method) => (method === "batchWith" ? before() : undefined) })
      const { id: connectionId } = await connect(t)
      before = async () => {
        before = async () => undefined
        await t.api.removeConnection({ connectionId }, t.as("alex"))
      }
      await expect(
        what === "description"
          ? t.api.updateConnection({ connectionId, description: "Oslo" }, t.as("alex"))
          : t.api.addConnectionSecret({ connectionId, secret: "shpss_2" }, t.as("alex"))
      ).rejects.toMatchObject({ code: "NOT_FOUND" })
      expect(await t.secretRows()).toEqual([])
      await t.settle()
      expect(t.events().map(({ type }) => type)).toEqual(["connection.created", "connection.removed"])
    }
  )
})

describe("the secrets of a connection", () => {
  it("count beside each other until the earlier one runs out", async () => {
    const t = open()
    const { id: connectionId, path } = await connect(t)
    travel(hours(1))
    await t.api.addConnectionSecret({ connectionId, secret: "shpss_2", keepPreviousHours: 2 }, t.as("alex"))
    const send = async (secret: string, id: string) => (await t.postTo(path, fromShopify({ secret, id }))).status
    expect([await send(shopifySecret, "a"), await send("shpss_2", "b")]).toEqual([200, 200])
    const { secrets } = await t.api.listConnectionSecrets({ connectionId }, t.as("alex"))
    expect(secrets.map(({ expiresAt }) => expiresAt)).toEqual([null, new Date(Date.now() + hours(2))])
    travel(hours(2))
    expect([await send(shopifySecret, "c"), await send("shpss_2", "d")]).toEqual([401, 200])
    await t.settle()
  })

  it("can end at once, all but the newest", async () => {
    const t = open()
    const { id: connectionId, path } = await connect(t)
    const [first] = await t.secretRows()
    const { secret } = await t.api.addConnectionSecret({ connectionId, secret: "shpss_2" }, t.as("alex"))
    const remove = async (secretId: string) => t.api.removeConnectionSecret({ connectionId, secretId }, t.as("alex"))
    await expect(remove(secret.id)).rejects.toMatchObject({ code: "CONFLICT" })
    await Promise.allSettled([remove(first!.id), remove(first!.id)])
    await expect(remove(first!.id)).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect((await t.postTo(path, fromShopify())).status).toBe(401)
    await t.settle()
    expect(t.events("connection.updated").map(({ data }) => (data as { changed: string[] }).changed)).toEqual([
      ["secret"],
      ["secret"]
    ])

    await t.api.addConnectionSecret({ connectionId, secret: "shpss_3", keepPreviousHours: 0 }, t.as("alex"))
    expect(await t.secretRows()).toHaveLength(1)
  })

  it("are five at most, unless the earlier ones end", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    const next = async (keepPreviousHours?: number) =>
      t.api.addConnectionSecret({ connectionId, secret: "shpss_n", keepPreviousHours }, t.as("alex"))
    for (let count = 1; count < 5; count += 1) {
      await next()
    }
    await expect(next()).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" })
    await next(0)
    expect(await t.secretRows()).toHaveLength(1)
  })

  it("aren't those of another connection, nor of a destination", async () => {
    const t = open()
    const [one, other] = [await connect(t), await connect(t)]
    const { destination, secret } = await add(t)
    const { secrets } = await t.api.listConnectionSecrets({ connectionId: other.id }, t.as("alex"))
    for (const secretId of [secrets[0]!.id, secret.id]) {
      await expect(t.api.getConnectionSecret({ connectionId: one.id, secretId }, t.as("alex"))).rejects.toMatchObject({
        code: "NOT_FOUND"
      })
    }
    await expect(
      t.api.getSecret({ destinationId: destination.id, secretId: secrets[0]!.id }, t.as("alex"))
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("are stored again under a new key, beside those of destinations", async () => {
    const t = open()
    const { path } = await connect(t)
    await add(t)
    const before = (await t.secretRows()).map(({ encryptedSecret }) => encryptedSecret)
    const newKey = "a new key of the tests, which is long enough too"
    const later = open({ encryptionKey: [newKey, encryptionKey] }, { beside: t })
    expect((await later.postTo(path, fromShopify({ id: "a" }))).status).toBe(200)
    await later.run()
    const after = (await t.secretRows()).map(({ encryptedSecret }) => encryptedSecret)
    expect(after).toHaveLength(2)
    expect(after.filter((secret) => before.includes(secret))).toEqual([])
    const last = open({ encryptionKey: newKey }, { beside: t })
    expect((await last.postTo(path, fromShopify({ id: "b" }))).status).toBe(200)
    await last.settle()
  })

  it("can't be added once the source is gone from the code", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    const later = setup({ sources: {} }, { beside: t })
    await expect(
      later.api.addConnectionSecret({ connectionId, secret: "shpss_2" }, later.as("alex"))
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
    // It can still be read and removed.
    await later.api.getConnection({ connectionId }, later.as("alex"))
    await later.api.removeConnection({ connectionId }, later.as("alex"))
  })
})

describe("removing a connection", () => {
  it("takes it away at once with its secrets, and its log a part at a time", async () => {
    const t = open()
    const { id: connectionId, path } = await connect(t)
    const other = await connect(t)
    await t.postTo(other.path, fromShopify())
    await t.settle()
    const [example] = await t.receivedRows()
    await t.db.createMany({
      model: "webhooks.receivedEvent",
      data: Array.from({ length: 1200 }, (_, index) => ({ ...example, id: `row_${index}`, connectionId }))
    })
    const before = await reads(t, connectionId, "alex")
    const remove = async () => t.api.removeConnection({ connectionId }, t.as("alex"))
    const outcomes = await Promise.allSettled([remove(), remove()])
    expect(outcomes.some(({ status }) => status === "fulfilled")).toBe(true)
    await t.settle()

    await expect(reads(t, connectionId, "alex")).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect((await t.postTo(path, fromShopify())).status).toBe(404)
    expect((await t.secretRows()).map((row) => row.connectionId)).toEqual([other.id])
    expect(t.events("connection.removed").map(({ data }) => data)).toEqual([{ connection: asText(before) }])
    expect((await t.receivedRows()).length).toBeGreaterThan(1)

    await t.run()
    expect((await t.receivedRows()).map((row) => row.connectionId)).toEqual([other.id])
    expect((await t.connectionRows()).map(({ id }) => id)).toEqual([other.id])
  })

  it("happens with the organization, and only to its own", async () => {
    const t = open()
    const acme = [await connect(t), await connect(t)]
    const globex = await connect(t, { userId: "gus" })
    for (const { path } of [...acme, globex]) {
      await t.postTo(path, fromShopify())
    }
    await t.settle()
    let done = false
    for (let part = 0; !done && part < 10; part += 1) {
      ;({ done } = await t.api.removeOrganization({ orgId: "acme" }))
    }
    expect(done).toBe(true)
    await t.settle()
    expect((await t.connectionRows()).map(({ id }) => id)).toEqual([globex.id])
    expect((await t.receivedRows()).map(({ connectionId }) => connectionId)).toEqual([globex.id])
    expect((await t.secretRows()).map(({ connectionId }) => connectionId)).toEqual([globex.id])
    const removed = t
      .events("connection.removed")
      .map(({ data }) => (data as { connection: { id: string } }).connection)
    expect(new Set(removed.map(({ id }) => id))).toEqual(new Set(acme.map(({ id }) => id)))
    expect(removed).toHaveLength(2)
  })

  it("doesn't happen when the person who added it goes", async () => {
    const t = open()
    const { id: connectionId } = await connect(t)
    const globex = await connect(t, { userId: "gus" })
    await t.api.removeUser({ userId: "alex" })
    expect((await t.api.getConnection({ connectionId })).connection.createdBy).toBeNull()
    expect((await t.api.getConnection({ connectionId: globex.id })).connection.createdBy).toBe("gus")
  })
})

describe("a destination", () => {
  it("can't be where a connection gets its own", async () => {
    const t = open()
    const { id, path } = await connect(t)
    const { destination } = await add(t)
    const message = "This is an address where this app gets webhooks itself. Use one of another system."
    const refused = { code: "INVALID_INPUT", issues: [{ message, path: ["url"] }] }
    for (const url of [`https://app.example.com${path}`, `https://example.org/v1/connections/${id}/received-events/`]) {
      await expect(add(t, { url })).rejects.toMatchObject(refused)
      await expect(t.api.update({ destinationId: destination.id, url }, t.as("alex"))).rejects.toMatchObject(refused)
    }
    // Another app's address looks the same.
    await add(t, { url: `https://app.example.com${path.replace(id, "another")}` })
    await add(t, { url: `https://app.example.com${path.replace(id, "%E0%A4%A")}` })
  })
})

describe("what an organization can connect", () => {
  it("is what its admin sees of the app's sources", async () => {
    const t = open()
    const { sources: shown } = await t.api.listSources({}, t.as("alex"))
    expect(shown).toEqual([
      {
        name: "shops",
        type: "shopify",
        events: ["orders/create", "orders/paid"],
        secretFrom: "sender",
        hasConnections: true,
        path: null
      },
      { name: "code", type: "github", events: ["*"], secretFrom: "app", hasConnections: true, path: null },
      { name: "other", type: "standardWebhooks", events: ["*"], secretFrom: "sender", hasConnections: true, path: null }
    ])
    expect((await t.api.getSource({ source: "shops" }, t.as("alex"))).source).toEqual(shown[0])
    await expect(t.api.getSource({ source: "stripe" }, t.as("alex"))).rejects.toMatchObject({ code: "NOT_FOUND" })
    const all = await t.api.listSources({}, t.as("sam"))
    expect(all.sources.map(({ name, path }) => [name, path])).toEqual([
      ["stripe", "/api/apps/webhooks/sources/stripe/received-events"],
      ["shops", null],
      ["code", null],
      ["other", null]
    ])
    for (const call of [
      async () => t.api.listSources({}, t.as("bob")),
      async () => t.api.getSource({ source: "shops" }, t.as("bob"))
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" })
    }
  })
})
