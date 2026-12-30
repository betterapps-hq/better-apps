import { describe, expect, it, vi } from "vite-plus/test"
import {
  add,
  encryptionKey,
  hours,
  minutes,
  receiver,
  setup,
  start,
  stopTheClock,
  travel,
  type TestApp
} from "../test/app.js"
import { codeOf, refusal } from "../test/errors.js"
import { createLatch } from "../test/receivers.js"
import { verifyWebhook } from "./verify.js"

stopTheClock()

/** Which of some secrets the last request was signed with. */
async function signedWith(t: Pick<TestApp, "receivers">, values: readonly string[]): Promise<string[]> {
  const { url, headers, body } = t.receivers.requests.at(-1)!
  const signed: string[] = []
  for (const value of values) {
    await verifyWebhook(new Request(url, { method: "POST", headers, body }), value).then(
      () => signed.push(value),
      () => undefined
    )
  }
  return signed
}

describe("rotateSecret", () => {
  it("signs with both until the earlier one runs out", async () => {
    const t = setup()
    const { destination, secret: first } = await add(t)
    const ref = { destinationId: destination.id }
    travel(minutes(1))
    const { secret: second } = await t.api.rotateSecret(ref, t.as("alex"))
    expect(second).toMatchObject({
      destinationId: destination.id,
      expiresAt: null,
      value: expect.stringMatching(/^whsec_/)
    })
    const values = [first.value, second.value]

    const { secrets } = await t.api.listSecrets(ref, t.as("alex"))
    expect(secrets).toEqual([
      { id: second.id, destinationId: destination.id, createdAt: second.createdAt, expiresAt: null },
      { id: first.id, destinationId: destination.id, createdAt: start, expiresAt: new Date(Date.now() + hours(24)) }
    ])
    await t.pay()
    expect(await signedWith(t, values)).toEqual(values)

    travel(hours(24))
    await t.pay()
    expect(await signedWith(t, values)).toEqual([second.value])
    expect((await t.api.listSecrets(ref, t.as("alex"))).secrets.map(({ id }) => id)).toEqual([second.id])
    expect(await codeOf(t.api.getSecret({ ...ref, secretId: first.id }, t.as("alex")))).toBe("NOT_FOUND")
    expect(t.events("secret.rotated")).toMatchObject([
      { author: { userId: "alex" }, data: { destination: { id: destination.id }, secretId: second.id } }
    ])
    expect(JSON.stringify(t.events())).not.toContain("whsec_")
  })

  it("answers with 201 and where the secret is", async () => {
    const t = setup()
    const { destination } = await add(t)
    const response = await t.fetch("POST", `/destinations/${destination.id}/secrets`, { body: {}, userId: "alex" })
    const { secret } = (await response.json()) as { secret: { id: string; value?: string } }
    expect(response.status).toBe(201)
    const path = `/destinations/${destination.id}/secrets/${secret.id}`
    expect(response.headers.get("location")).toBe(`/api/apps/webhooks${path}`)
    const { value: _shownOnce, ...rest } = secret
    expect(await (await t.fetch("GET", path, { userId: "alex" })).json()).toEqual({ secret: rest })
  })

  it("can end the earlier ones at once, such as when one leaked", async () => {
    const t = setup()
    const { destination, secret: first } = await add(t)
    travel(1)
    await t.api.rotateSecret({ destinationId: destination.id }, t.as("alex"))
    travel(1)
    const { secret } = await t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours: 0 }, t.as("alex"))
    expect(await t.secretRows()).toMatchObject([{ id: secret.id }])
    await t.pay()
    expect(await signedWith(t, [first.value, secret.value])).toEqual([secret.value])
  })

  it("never keeps an earlier one longer than before", async () => {
    const t = setup()
    const { destination, secret: first } = await add(t)
    const rotate = async (keepPreviousHours: number) =>
      t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours }, t.as("alex"))
    await rotate(1)
    travel(minutes(10))
    await rotate(168)
    const { secret } = await t.api.getSecret({ destinationId: destination.id, secretId: first.id }, t.as("alex"))
    expect(secret.expiresAt).toEqual(new Date(start.getTime() + hours(1)))
  })

  it("stops at five, unless the earlier ones end", async () => {
    const t = setup()
    const { destination } = await add(t)
    const rotate = async (keepPreviousHours?: number) => {
      travel(1)
      return t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours }, t.as("alex"))
    }
    for (let count = 1; count < 5; count += 1) {
      await rotate()
    }
    expect(await refusal(rotate())).toMatchObject({
      code: "LIMIT_EXCEEDED",
      message: expect.stringContaining("5 secrets")
    })
    await rotate(0)
    expect(await t.secretRows()).toHaveLength(1)
  })

  it("keeps the one that doesn't run out when two people rotate at once", async () => {
    let isHeld = false
    const latch = createLatch()
    const t = setup(
      {},
      {
        onQuery: async (method, args) => {
          if (isHeld && method === "batch" && JSON.stringify(args).includes("encryptedSecret")) {
            isHeld = false
            await latch.opened
          }
        }
      }
    )
    const { destination } = await add(t)
    const ref = { destinationId: destination.id }
    isHeld = true
    const slow = t.api.rotateSecret(ref, t.as("alex"))
    await vi.waitFor(() => expect(isHeld).toBe(false), { timeout: 20_000 })
    travel(1000)
    const { secret: quick } = await t.api.rotateSecret(ref, t.as("alex"))
    latch.open()
    // It was made first and saved last, so it ended the other one.
    const { secret: lasting } = await slow
    const { secrets } = await t.api.listSecrets(ref, t.as("alex"))
    expect(secrets[0]).toMatchObject({ id: lasting.id, expiresAt: null })
    expect(await codeOf(t.api.removeSecret({ ...ref, secretId: lasting.id }, t.as("alex")))).toBe("CONFLICT")
    await t.api.removeSecret({ ...ref, secretId: quick.id }, t.as("alex"))
  })

  it.each([-1, 169, Number.NaN])("takes no %o hours", async (keepPreviousHours) => {
    const t = setup()
    const { destination } = await add(t)
    expect(await codeOf(t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours }, t.as("alex")))).toBe(
      "INVALID_INPUT"
    )
  })
})

describe("removeSecret", () => {
  it("ends an earlier secret, and never the newest", async () => {
    const t = setup()
    const { destination, secret: first } = await add(t)
    const ref = { destinationId: destination.id }
    expect(await refusal(t.api.removeSecret({ ...ref, secretId: first.id }, t.as("alex")))).toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("Make a new one first.")
    })
    travel(1)
    const { secret: second } = await t.api.rotateSecret(ref, t.as("alex"))
    const path = `/destinations/${destination.id}/secrets/${first.id}`
    expect((await t.fetch("DELETE", path, { userId: "alex" })).status).toBe(204)
    expect((await t.fetch("DELETE", path, { userId: "alex" })).status).toBe(404)
    expect(await t.secretRows()).toMatchObject([{ id: second.id }])
    expect(t.events("secret.removed")).toMatchObject([
      { data: { destination: { id: destination.id }, secretId: first.id } }
    ])
  })

  it("doesn't find a secret through another destination", async () => {
    const t = setup()
    const one = await add(t)
    const other = await add(t)
    travel(1)
    await t.api.rotateSecret({ destinationId: one.destination.id }, t.as("alex"))
    const wrong = { destinationId: other.destination.id, secretId: one.secret.id }
    expect(await codeOf(t.api.getSecret(wrong, t.as("alex")))).toBe("NOT_FOUND")
    expect(await codeOf(t.api.removeSecret(wrong, t.as("alex")))).toBe("NOT_FOUND")
    expect(await t.secretRows()).toHaveLength(3)
  })
})

describe("a new encryptionKey", () => {
  const newKey = "another key of the tests, also long enough"

  it("signs the same, and stores the secrets again, so the earlier key can go", async () => {
    const earlier = setup()
    const { destination, secret } = await add(earlier)
    const [stored] = await earlier.secretRows()

    const both = setup({ encryptionKey: [newKey, encryptionKey] }, { beside: earlier })
    await both.pay()
    expect(await signedWith(both, [secret.value])).toEqual([secret.value])
    await both.run()
    const [storedAgain] = await both.secretRows()
    expect(storedAgain!.encryptedSecret).not.toBe(stored!.encryptedSecret)
    expect({ ...storedAgain, encryptedSecret: "" }).toEqual({ ...stored, encryptedSecret: "" })
    // Once is enough.
    await both.run()
    expect(await both.secretRows()).toEqual([storedAgain])

    const newer = setup({ encryptionKey: newKey }, { beside: earlier })
    await newer.pay()
    expect(newer.receivers.requests).toHaveLength(1)
    expect(await signedWith(newer, [secret.value])).toEqual([secret.value])
    expect([...both.errors, ...newer.errors]).toEqual([])
    expect(destination.id).toBe(storedAgain!.destinationId)
  })

  it("leaves the rest for the next run after half a minute", async () => {
    const earlier = setup()
    for (let index = 0; index < 3; index += 1) {
      await add(earlier)
    }
    const stored = new Set((await earlier.secretRows()).map(({ encryptedSecret }) => encryptedSecret))
    const both = setup(
      { encryptionKey: [newKey, encryptionKey] },
      {
        beside: earlier,
        onQuery: (method, [query]) => {
          if (method === "updateMany" && (query as { model: string }).model === "webhooks.secret") {
            travel(20_000)
          }
        }
      }
    )
    const left = async () => (await both.secretRows()).filter(({ encryptedSecret }) => stored.has(encryptedSecret))
    await both.run()
    expect(await left()).toHaveLength(1)
    await both.run()
    expect(await left()).toEqual([])
  })

  it("leaves a damaged secret as it is, and stores the others again", async () => {
    const earlier = setup()
    await add(earlier)
    await add(earlier)
    const [damaged, fine] = await earlier.secretRows()
    const encryptedSecret = damaged!.encryptedSecret.slice(0, 30)
    await earlier.db.updateMany({
      model: "webhooks.secret",
      where: [{ field: "id", value: damaged!.id }],
      update: { encryptedSecret }
    })
    const both = setup({ encryptionKey: [newKey, encryptionKey] }, { beside: earlier })
    await both.run()
    const rows = await both.secretRows()
    expect(rows.find(({ id }) => id === damaged!.id)!.encryptedSecret).toBe(encryptedSecret)
    expect(rows.find(({ id }) => id === fine!.id)!.encryptedSecret).not.toBe(fine!.encryptedSecret)
    expect(both.errors).toEqual([])
  })

  it("doesn't read a secret that was copied from another destination", async () => {
    const t = setup()
    const mine = await add(t)
    const other = await add(t, { userId: "gus" })
    const rows = await t.secretRows()
    const stolen = rows.find(({ destinationId }) => destinationId === other.destination.id)!
    await t.db.updateMany({
      model: "webhooks.secret",
      where: [{ field: "destinationId", value: mine.destination.id }],
      update: { encryptedSecret: stolen.encryptedSecret }
    })
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(t.errors).toHaveLength(1)
  })

  it("keeps events while an earlier secret can't be read, until that one ends", async () => {
    const t = setup()
    const { destination, secret } = await add(t)
    travel(1)
    const encryptedSecret = "AAAAAAAA.AAAA.AAAA"
    await t.db.updateMany({
      model: "webhooks.secret",
      where: [{ field: "id", value: secret.id }],
      update: { encryptedSecret }
    })
    await t.api.rotateSecret({ destinationId: destination.id }, t.as("alex"))
    // A receiver that still has the earlier one would refuse it.
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    travel(1)
    const last = await t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours: 0 }, t.as("alex"))
    await t.runFor(minutes(2))
    expect(await signedWith(t, [last.secret.value])).toEqual([last.secret.value])
  })

  it("keeps events until the app has the key again", async () => {
    const t = setup()
    const { destination, secret } = await add(t)
    const [row] = await t.secretRows()
    // As if the app started with a key that didn't store this secret.
    await t.db.updateMany({
      model: "webhooks.secret",
      where: [{ field: "id", value: row!.id }],
      update: { encryptedSecret: row!.encryptedSecret.replace(/^[^.]+/, "AAAAAAAA") }
    })
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    expect(t.errors.map(String)).toEqual([
      expect.stringContaining(`The secret of webhook destination ${destination.id} can't be read`)
    ])
    expect(JSON.stringify(t.errors.map(String))).not.toContain(row!.encryptedSecret)
    await t.runFor(minutes(5))
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])

    await t.db.updateMany({
      model: "webhooks.secret",
      where: [{ field: "id", value: row!.id }],
      update: { encryptedSecret: row!.encryptedSecret }
    })
    await t.runFor(minutes(2))
    expect(t.receivers.to(receiver)).toHaveLength(1)
    expect(await signedWith(t, [secret.value])).toEqual([secret.value])
  })
})
