import { describe, expect, it } from "vite-plus/test"
import { add, minutes, receiver, setup, start, stopTheClock, travel, type TestApp } from "../test/app.js"
import { codeOf, refusal } from "../test/errors.js"

stopTheClock()

const unknownId = "7f1f2a52-0000-4000-8000-000000000000"

describe("create", () => {
  it("adds a destination with its first secret, which is shown this once", async () => {
    const t = setup()
    const made = await t.api.create(
      { url: ` ${receiver} `, events: ["invoice.sent", "invoice.paid", "invoice.paid"], description: "Our shop" },
      t.as("alex")
    )
    expect(made).toEqual({
      destination: {
        id: expect.any(String),
        orgId: "acme",
        allOrgs: false,
        url: receiver,
        queue: null,
        description: "Our shop",
        metadata: null,
        events: ["invoice.paid", "invoice.sent"],
        status: "enabled",
        statusReason: null,
        failingSince: null,
        createdBy: "alex",
        createdAt: start,
        updatedAt: start,
        pendingCount: 0,
        failedCount: 0,
        nextAttemptTime: null
      },
      secret: {
        id: expect.any(String),
        destinationId: made.destination.id,
        createdAt: start,
        expiresAt: null,
        value: expect.stringMatching(/^whsec_/)
      }
    })
    expect(await t.api.get({ destinationId: made.destination.id }, t.as("alex"))).toEqual({
      destination: made.destination
    })
    expect(JSON.stringify([await t.secretRows(), t.events()])).not.toContain(made.secret.value)
    expect(t.events()).toMatchObject([
      { type: "destination.created", author: { userId: "alex" }, data: { destination: { id: made.destination.id } } }
    ])
  })

  it("answers with 201 and where the destination is", async () => {
    const t = setup()
    const response = await t.fetch("POST", "/destinations", { body: { url: receiver, events: ["*"] }, userId: "alex" })
    const { destination } = (await response.json()) as { destination: { id: string } }
    expect(response.status).toBe(201)
    expect(response.headers.get("location")).toBe(`/api/apps/webhooks/destinations/${destination.id}`)
    const got = await t.fetch("GET", `/destinations/${destination.id}`, { userId: "alex" })
    expect(await got.json()).toEqual({ destination })
  })

  it.each([
    ["an address without https", { url: "http://example.com" }, "url", "Use an address that starts with https://."],
    [
      "an address of this computer",
      { url: "https://localhost/" },
      "url",
      "Use an address that anyone on the internet can reach."
    ],
    ["an address that's too long", { url: `https://example.com/${"x".repeat(2048)}` }, "url", undefined],
    ["no events", { events: [] }, "events", undefined],
    ["an event that nobody sends", { events: ["invoice.lost"] }, "events", undefined],
    ["an event that stays inside", { events: ["report.made"] }, "events", undefined],
    ["one of webhooks' own events", { events: ["delivery.failed"] }, "events", undefined],
    ["all events and one more", { events: ["*", "invoice.paid"] }, "events", undefined],
    ["a description that's too long", { description: "x".repeat(501) }, "description", undefined],
    ["data without a schema for it", { metadata: { formId: "form_1" } }, "metadata", undefined]
  ])("refuses %s", async (_what, changes, field, message = "") => {
    const t = setup()
    const refused = await refusal(t.api.create({ url: receiver, events: ["*"], ...(changes as object) }, t.as("alex")))
    expect(refused).toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining(message) })
    expect((refused.paths[0] as unknown[])[0]).toBe(field)
    expect(await t.destinationRows()).toEqual([])
  })

  it("refuses what it doesn't know, such as a queue", async () => {
    const t = setup()
    const body = { url: receiver, events: ["*"], queue: { type: "sqs" } }
    const response = await t.fetch("POST", "/destinations", { body, userId: "alex" })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } })
  })

  it("stops at the most that an organization can have", async () => {
    const t = setup({ maxPerOrg: 2 })
    const first = await add(t)
    await add(t)
    expect(await refusal(add(t))).toMatchObject({
      code: "LIMIT_EXCEEDED",
      message: "An organization can have up to 2 webhook destinations. Remove one to add another."
    })
    expect(await codeOf(t.api.create({ url: receiver, events: ["*"], orgId: "acme" }))).toBe("LIMIT_EXCEEDED")
    // Another organization has its own, and those for all of them don't count.
    await add(t, { userId: "gus" })
    await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    await t.api.remove({ destinationId: first.destination.id }, t.as("alex"))
    await add(t)
  })
})

describe("list", () => {
  async function many(t: TestApp, count: number) {
    const ids: string[] = []
    for (let index = 0; index < count; index += 1) {
      // Three at a time share a moment, so only their ids tell them apart.
      travel(index % 3 === 0 ? 1000 : 0)
      ids.push((await add(t)).destination.id)
    }
    return ids
  }

  it("gives each destination once, a page at a time, the oldest or the newest first", async () => {
    const t = setup({ maxPerOrg: 20 })
    const ids = await many(t, 10)
    for (const direction of ["asc", "desc"] as const) {
      const seen: { id: string; createdAt: Date }[] = []
      let cursor: string | undefined
      let pages = 0
      do {
        const page = await t.api.list({ direction, limit: 4, cursor }, t.as("alex"))
        seen.push(...page.destinations)
        cursor = page.cursor ?? undefined
        pages += 1
      } while (cursor !== undefined)
      expect(pages).toBe(3)
      expect(seen.map(({ id }) => id).sort()).toEqual([...ids].sort())
      const times = seen.map(({ createdAt }) => createdAt.getTime())
      expect(times).toEqual([...times].sort((one, other) => (direction === "asc" ? one - other : other - one)))
    }
    expect((await t.api.list(undefined, t.as("alex"))).cursor).toBeNull()
  })

  it("finds some by their status, also over HTTP", async () => {
    const t = setup()
    const one = await add(t)
    const other = await add(t)
    await t.api.update({ destinationId: one.destination.id, status: "paused" }, t.as("alex"))
    const found = await t.api.list({ status: ["paused", "disabled"] }, t.as("alex"))
    expect(found.destinations.map(({ id }) => id)).toEqual([one.destination.id])
    const response = await t.fetch("GET", "/destinations?status=enabled&limit=5", { userId: "alex" })
    expect(await response.json()).toMatchObject({ destinations: [{ id: other.destination.id }], cursor: null })
  })

  it.each(["nonsense", btoa("[]"), btoa('["yesterday","x"]'), btoa('["2027-01-04T08:00:00.000Z",5]')])(
    "refuses a cursor that isn't one: %s",
    async (cursor) => {
      const t = setup()
      expect(await refusal(t.api.list({ cursor }, t.as("alex")))).toEqual({
        code: "INVALID_INPUT",
        message: "That page cursor isn't valid.",
        paths: [["cursor"]]
      })
    }
  )

  it("refuses a filter by data that the app doesn't keep", async () => {
    const t = setup()
    const response = await t.fetch("GET", `/destinations?metadata=${encodeURIComponent('{"formId":"1"}')}`, {
      userId: "alex"
    })
    expect(response.status).toBe(400)
  })
})

describe("update", () => {
  it("changes what it's given, and says what that was", async () => {
    const t = setup()
    const { destination } = await add(t, { events: ["invoice.paid"] })
    travel(minutes(1))
    const changes = { url: "https://new.example.com/", events: ["invoice.sent"], description: "New" }
    const updated = await t.api.update({ destinationId: destination.id, ...changes }, t.as("alex"))
    expect(updated).toEqual({ destination: { ...destination, ...changes, updatedAt: new Date() } })
    expect(await t.api.get({ destinationId: destination.id }, t.as("alex"))).toEqual(updated)
    expect(t.events("destination.updated")).toMatchObject([
      { data: { destination: { url: changes.url }, changed: ["url", "events", "description"] } }
    ])
    await t.api.update({ destinationId: destination.id, description: null }, t.as("alex"))
    expect((await t.api.get({ destinationId: destination.id }, t.as("alex"))).destination.description).toBeNull()
  })

  it("does nothing when nothing changes", async () => {
    const t = setup()
    const { destination } = await add(t, { events: ["invoice.paid", "invoice.sent"] })
    travel(minutes(1))
    const same = await t.api.update(
      {
        destinationId: destination.id,
        url: receiver,
        events: ["invoice.sent", "invoice.paid"],
        status: "enabled",
        description: null
      },
      t.as("alex")
    )
    expect(same).toEqual({ destination })
    expect(t.events("destination.updated")).toEqual([])
    expect(await t.destinationRows()).toMatchObject([{ updatedAt: start, nextSendTime: null }])
  })

  it("needs something to change", async () => {
    const t = setup()
    const { destination } = await add(t)
    expect(await codeOf(t.api.update({ destinationId: destination.id }, t.as("alex")))).toBe("INVALID_INPUT")
    const response = await t.fetch("PATCH", `/destinations/${destination.id}`, { body: {}, userId: "alex" })
    expect(response.status).toBe(400)
  })

  it("keeps a chosen event that's no longer offered, and takes no other", async () => {
    let isOver = false
    const t = setup({ isOffered: ({ type }) => type !== "invoice.sent" || !isOver })
    const { destination } = await add(t, { events: ["invoice.sent"] })
    isOver = true
    const change = async (events: string[]) => t.api.update({ destinationId: destination.id, events }, t.as("alex"))
    expect((await change(["invoice.paid", "invoice.sent"])).destination.events).toEqual([
      "invoice.paid",
      "invoice.sent"
    ])
    await change(["invoice.paid"])
    expect(await codeOf(change(["invoice.sent"]))).toBe("INVALID_INPUT")
  })

  it("keeps the events of whoever was last when two people change them at once", async () => {
    const t = setup()
    const { destination } = await add(t, { events: ["invoice.paid"] })
    const change = async (events: string[]) =>
      (await t.api.update({ destinationId: destination.id, events }, t.as("alex"))).destination.events
    const same = ["invoice.paid", "invoice.sent"]
    expect(await Promise.all([change(same), change(same)])).toEqual([same, same])
    await change(["invoice.paid"])
    await Promise.all([change(["*"]), change(["invoice.sent"])])
    const { destination: after } = await t.api.get({ destinationId: destination.id }, t.as("alex"))
    expect([["*"], ["invoice.sent"]]).toContainEqual(after.events)
  })

  it("changes nothing and tells nobody when somebody removes it at the same moment", async () => {
    let isRemoved = false
    const t = setup(
      {},
      {
        // Another server removes it right before the change is saved.
        onQuery: async (method, args) => {
          if (method === "batchWith" && !isRemoved && JSON.stringify(args).includes("https://new.example.com/")) {
            isRemoved = true
            await t.db.updateMany({
              model: "webhooks.destination",
              where: [{ field: "url", value: receiver }],
              update: { status: "disabled", removedAt: new Date() }
            })
          }
        }
      }
    )
    const { destination } = await add(t)
    const changes = { url: "https://new.example.com/", events: ["invoice.sent"] }
    const change = t.api.update({ destinationId: destination.id, ...changes }, t.as("alex"))
    expect(await codeOf(change)).toBe("NOT_FOUND")
    expect(isRemoved).toBe(true)
    expect(await t.destinationRows()).toMatchObject([{ url: receiver, status: "disabled" }])
    expect(t.events("destination.updated")).toEqual([])
  })

  it("checks a new address", async () => {
    const t = setup()
    const { destination } = await add(t)
    const change = t.api.update({ destinationId: destination.id, url: "https://10.0.0.1/" }, t.as("alex"))
    expect(await refusal(change)).toMatchObject({ code: "INVALID_INPUT", paths: [["url"]] })
  })
})

describe("remove", () => {
  it("takes a destination away with everything of it", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    expect((await t.fetch("DELETE", `/destinations/${destination.id}`, { userId: "alex" })).status).toBe(204)
    expect(t.events("destination.removed")).toMatchObject([
      { data: { destination: { id: destination.id, status: "enabled" } } }
    ])
    expect(await codeOf(t.api.get({ destinationId: destination.id }, t.as("alex")))).toBe("NOT_FOUND")
    expect((await t.fetch("DELETE", `/destinations/${destination.id}`, { userId: "alex" })).status).toBe(404)
    expect((await t.api.list(undefined, t.as("alex"))).destinations).toEqual([])
    for (const model of [
      "webhooks.destination",
      "webhooks.subscription",
      "webhooks.secret",
      "webhooks.delivery",
      "webhooks.attempt"
    ]) {
      expect(await t.db.count({ model })).toBe(0)
    }
    await t.pay()
    expect(t.receivers.requests).toHaveLength(1)
  })
})

describe("two people who remove the same thing at the same moment", () => {
  it.each(["destination", "secret"] as const)(
    "both see that the %s is gone, and the app hears it once",
    async (what) => {
      let other: (() => Promise<unknown>) | undefined
      const t = setup(
        {},
        {
          // The other one is done right before the first is saved.
          onQuery: async (method) => {
            const first = method === "batchWith" ? other : undefined
            if (first) {
              other = undefined
              await first()
            }
          }
        }
      )
      const { destination, secret } = await add(t)
      const destinationId = destination.id
      await t.api.rotateSecret({ destinationId }, t.as("alex"))
      const remove = async () =>
        what === "secret"
          ? t.api.removeSecret({ destinationId, secretId: secret.id }, t.as("alex"))
          : t.api.remove({ destinationId }, t.as("alex"))
      other = remove
      await remove()
      expect(other).toBeUndefined()
      expect(t.events(`${what}.removed`)).toHaveLength(1)
    }
  )
})

describe("who can manage destinations", () => {
  const everyCall = (t: TestApp, destinationId: string, secretId: string) =>
    [
      ["GET", `/destinations/${destinationId}`],
      ["PATCH", `/destinations/${destinationId}`, { description: "Mine" }],
      ["DELETE", `/destinations/${destinationId}`],
      ["GET", `/destinations/${destinationId}/secrets`],
      ["POST", `/destinations/${destinationId}/secrets`, {}],
      ["GET", `/destinations/${destinationId}/secrets/${secretId}`],
      ["DELETE", `/destinations/${destinationId}/secrets/${secretId}`]
    ] as const satisfies readonly (readonly [string, string, unknown?])[]

  it("is an organization's owners and admins", async () => {
    const t = setup()
    const { destination, secret } = await add(t)
    const { destination: ofAll, secret: ofAllSecret } = await t.api.create({
      url: receiver,
      events: ["*"],
      allOrgs: true
    })
    const { destination: ofNobody } = await add(t, { userId: "sol" })
    expect(ofNobody.orgId).toBeNull()
    for (const [method, path, body] of [
      ["GET", "/event-types"],
      ["GET", "/event-types/invoice.paid"],
      ["GET", "/queue-types"],
      ["GET", "/queue-types/testQueue"],
      ["GET", "/destinations"],
      ["POST", "/destinations", { url: receiver, events: ["*"] }]
    ] as const) {
      expect((await t.fetch(method, path, { body })).status).toBe(401)
      expect((await t.fetch(method, path, { body, userId: "bob" })).status).toBe(403)
    }
    // Whoever can't manage one hears that it isn't there, as for one that never was.
    for (const [id, secretId, strangers] of [
      [destination.id, secret.id, ["bob", "gus", "sol"]],
      [ofAll.id, ofAllSecret.id, ["alex", "bob", "gus", "sol"]],
      [unknownId, unknownId, ["alex"]]
    ] as const) {
      for (const [method, path, body] of everyCall(t, id, secretId)) {
        expect((await t.fetch(method, path, { body })).status).toBe(401)
        for (const userId of strangers) {
          const response = await t.fetch(method, path, { body, userId })
          expect(response.status).toBe(404)
          expect(await response.json()).toEqual({
            error: { code: "NOT_FOUND", message: "There's no such destination." }
          })
        }
      }
    }
    expect((await t.api.list(undefined, t.as("gus"))).destinations).toEqual([])
    expect((await t.api.list(undefined, t.as("sol"))).destinations.map(({ id }) => id)).toEqual([ofNobody.id])
    expect(await t.db.count({ model: "webhooks.destination" })).toBe(3)
  })

  it("is for the app to say", async () => {
    const asked: unknown[] = []
    const t = setup({
      canManage: ({ actor, orgId }) => {
        asked.push({ userId: actor.userId, orgId })
        return actor.userId === "bob"
      }
    })
    const { destination } = await add(t, { userId: "bob" })
    expect(await codeOf(add(t))).toBe("FORBIDDEN")
    expect(await codeOf(t.api.get({ destinationId: destination.id }, t.as("alex")))).toBe("NOT_FOUND")
    expect(asked).toContainEqual({ userId: "alex", orgId: "acme" })
    // It isn't even asked about another organization's, so a rule that forgets to compare them lets nobody in.
    asked.length = 0
    expect(await codeOf(t.api.get({ destinationId: destination.id }, t.as("gus")))).toBe("NOT_FOUND")
    expect(asked).toEqual([])
  })

  it("never lets a browser name an organization, or all of them", async () => {
    const t = setup()
    await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    for (const extra of [
      { orgId: "globex" },
      { orgId: "acme" },
      { orgId: null },
      { allOrgs: true },
      { allOrgs: false }
    ]) {
      const body = { url: receiver, events: ["*"], ...extra }
      expect((await t.fetch("POST", "/destinations", { body, userId: "alex" })).status).toBe(400)
      expect(await codeOf(t.api.create(body, t.as("alex")))).toBe("INVALID_INPUT")
      expect(await codeOf(t.api.list(extra, t.as("alex")))).toBe("INVALID_INPUT")
    }
    for (const query of ["orgId=globex", "allOrgs=true"]) {
      expect((await t.fetch("GET", `/destinations?${query}`, { userId: "alex" })).status).toBe(400)
    }
    expect(await t.db.count({ model: "webhooks.destination" })).toBe(1)
  })

  it("lets the app's own server code manage any, once it says whose", async () => {
    const t = setup()
    const mine = await t.api.create(
      { url: receiver, events: ["*"], orgId: "acme" },
      { author: { type: "user", userId: "bob" } }
    )
    expect(mine.destination).toMatchObject({ orgId: "acme", createdBy: "bob" })
    const all = await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    expect(all.destination).toMatchObject({ orgId: null, allOrgs: true, createdBy: null })
    const alone = await t.api.create({ url: receiver, events: ["*"], orgId: null })

    const listed = async (input: Parameters<typeof t.api.list>[0]) =>
      (await t.api.list(input)).destinations.map(({ id }) => id)
    expect(await listed({ orgId: "acme" })).toEqual([mine.destination.id])
    expect(await listed({ allOrgs: true })).toEqual([all.destination.id])
    expect(await listed({ orgId: null })).toEqual([alone.destination.id])
    await t.api.update({ destinationId: all.destination.id, description: "Ours" })

    for (const whose of [{}, { allOrgs: false }, { orgId: "acme", allOrgs: true }]) {
      expect(await codeOf(t.api.create({ url: receiver, events: ["*"], ...whose }))).toBe("INVALID_INPUT")
      expect(await codeOf(t.api.list(whose))).toBe("INVALID_INPUT")
    }
  })
})
