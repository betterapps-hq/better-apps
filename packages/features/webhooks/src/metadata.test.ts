import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { receiver, setup, stopTheClock } from "../test/app.js"
import { codeOf, refusal } from "../test/errors.js"

stopTheClock()

const form = z.strictObject({
  formId: z.string().trim().min(1),
  version: z.number().default(1),
  isDraft: z.boolean().optional(),
  tags: z.array(z.string()).optional()
})
const other = "https://hooks.example.com/other"

describe("what an app keeps with a destination", () => {
  it("is checked by its schema, when it's added and when it changes", async () => {
    const t = setup({ metadata: form })
    const { destination } = await t.api.create(
      { url: receiver, events: ["*"], metadata: { formId: " form_1 " } },
      t.as("alex")
    )
    expect(destination.metadata).toEqual({ formId: "form_1", version: 1 })
    const update = async (metadata: z.input<typeof form>) =>
      (await t.api.update({ destinationId: destination.id, metadata }, t.as("alex"))).destination.metadata
    // It's replaced as a whole.
    expect(await update({ formId: "form_1", version: 2, tags: ["a"] })).toEqual({
      formId: "form_1",
      version: 2,
      tags: ["a"]
    })
    expect(await update({ formId: "form_1" })).toEqual({ formId: "form_1", version: 1 })
    expect(t.events("destination.updated").map(({ data }) => (data as { changed: string[] }).changed)).toEqual([
      ["metadata"],
      ["metadata"]
    ])
    // The same in another order isn't a change.
    await update({ version: 1, formId: "form_1" })
    expect(t.events("destination.updated")).toHaveLength(2)
  })

  it("is refused with where it's wrong, also when it's left out", async () => {
    const t = setup({ metadata: form })
    const create = async (metadata?: unknown) =>
      refusal(t.api.create({ url: receiver, events: ["*"], metadata } as never, t.as("alex")))
    expect(await create({ formId: "" })).toMatchObject({ code: "INVALID_INPUT", paths: [["metadata", "formId"]] })
    expect(await create({ formId: "1", tags: ["a", 2] })).toMatchObject({ paths: [["metadata", "tags", 1]] })
    expect(await create()).toMatchObject({ code: "INVALID_INPUT", paths: [["metadata", "formId"]] })
    expect(await create(null)).toMatchObject({ code: "INVALID_INPUT", paths: [["metadata"]] })
    expect(await create({ formId: "x".repeat(4096) })).toMatchObject({
      code: "INVALID_INPUT",
      message: "The `metadata` can be up to 4 KB."
    })
    expect(await t.destinationRows()).toEqual([])
  })

  it("has to be JSON once the schema is done with it", async () => {
    const t = setup({ metadata: z.object({ at: z.coerce.date() }) })
    await expect(
      t.api.create({ url: receiver, events: ["*"], metadata: { at: "2027-01-04" } }, t.as("alex"))
    ).rejects.toThrow("has to return JSON")
  })

  it("finds destinations, in the app and over HTTP", async () => {
    const t = setup({ metadata: form })
    const create = async (metadata: z.input<typeof form>) =>
      (await t.api.create({ url: receiver, events: ["*"], metadata }, t.as("alex"))).destination.id
    const one = await create({ formId: "form_1" })
    const two = await create({ formId: "form_2", isDraft: true })
    await create({ formId: "form_3" })
    const find = async (metadata: object) =>
      (await t.api.list({ metadata }, t.as("alex"))).destinations.map(({ id }) => id).sort()
    expect(await find({ formId: "form_1" })).toEqual([one])
    expect(await find({ formId: ["form_1", "form_2"] })).toEqual([one, two].sort())
    expect(await find({ formId: ["form_1", "form_2"], isDraft: true })).toEqual([two])
    expect(await find({ version: 1 })).toHaveLength(3)
    expect(await find({ formId: "form_4" })).toEqual([])
    const query = `metadata=${encodeURIComponent(JSON.stringify({ formId: "form_2" }))}`
    const response = await t.fetch("GET", `/destinations?${query}`, { userId: "alex" })
    expect(await response.json()).toMatchObject({ destinations: [{ id: two }], cursor: null })
    // An undefined in it is a mistake, so it never finds everything.
    expect(await codeOf(find({ formId: undefined }))).toBe("INVALID_INPUT")
    expect(await codeOf(find({ 'a"b': 1 }))).toBe("INVALID_INPUT")
  })

  it("lets an app send a form's answers only to that form's destinations", async () => {
    const asked: unknown[] = []
    const t = setup({
      metadata: z.object({ invoiceId: z.string().optional() }),
      canReceive: ({ destination, event }) => {
        asked.push({ url: destination.url, events: destination.events, orgId: event.orgId })
        const invoiceId = destination.metadata?.invoiceId
        return (
          invoiceId === undefined ||
          event.subjects.some(({ subjectType, subjectId }) => subjectType === "invoice" && subjectId === invoiceId)
        )
      }
    })
    await t.api.create({ url: receiver, events: ["*"], metadata: { invoiceId: "invoice_a" } }, t.as("alex"))
    await t.api.create({ url: other, events: ["invoice.paid"] }, t.as("alex"))
    await t.pay({ id: "invoice_a" })
    await t.pay({ id: "invoice_b" })
    expect(t.receivers.to(receiver).map(({ event }) => (event.data as { invoice: { id: string } }).invoice.id)).toEqual(
      ["invoice_a"]
    )
    expect(t.receivers.to(other)).toHaveLength(2)
    expect(asked).toContainEqual({ url: receiver, events: ["*"], orgId: "acme" })
    expect(await t.deliveryRows()).toHaveLength(3)
  })
})
