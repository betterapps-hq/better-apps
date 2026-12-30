import { defineAnchor, elementAnchor } from "@better-apps/anchors"
import { createTestApp } from "@better-apps/testing"
import { eventModel, getFeatureTables, type StandardSchemaV1 } from "better-apps"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import type { CommentsEventData } from "./events.js"
import { comments, type Comment, type ShownThread } from "./index.js"
import { commentModel, threadModel } from "./schema.js"

const invoice = { canComment: () => true }

describe("comments", () => {
  it("declares its two tables, with the app's additional fields", () => {
    const tables = getFeatureTables([
      comments({
        subjects: { invoice },
        additionalFields: { thread: { priority: { type: "number", required: false } } }
      })
    ])
    expect(Object.keys(tables)).toEqual([threadModel, commentModel, eventModel])
    expect(tables[threadModel]?.fields.priority).toEqual({ type: "number", required: false })
    expect(tables[commentModel]?.fields.threadId?.references).toEqual({
      model: threadModel,
      field: "id",
      onDelete: "cascade"
    })
  })

  it("refuses options that can't work", () => {
    expect(() => comments({ subjects: {} })).toThrow("Comments need at least one subject type.")
    expect(() => comments({ subjects: { invoice }, anchors: [elementAnchor(), elementAnchor()] })).toThrow(
      'The "element" anchor kind is registered twice.'
    )
    expect(() =>
      comments({ subjects: { invoice }, additionalFields: { comment: { body: { type: "string" } } } })
    ).toThrow('"body" is a comments field, so it can\'t be an additional field.')
  })

  it("accepts the app's own body schema and anchor kinds", async () => {
    const blocks: StandardSchemaV1<unknown, { blocks: string[] }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) => {
          const found = (value as { blocks?: unknown }).blocks
          return Array.isArray(found) ? { value: { blocks: found } } : { issues: [{ message: "No blocks." }] }
        }
      }
    }
    const region = defineAnchor({
      kind: "region",
      schema: {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) => ({ value: value as { x: number; y: number } })
        }
      }
    })
    const { app } = createTestApp({
      subjects: { invoice: { canView: () => true } },
      features: [comments({ subjects: { invoice }, body: blocks, anchors: [region] })],
      users: [{ id: "ada" }]
    })
    const { thread, comment } = await app.api.comments.createThread(
      {
        subjectType: "invoice",
        subjectId: "1",
        comment: { text: "Bold claim", body: { blocks: ["*Bold* claim"], extra: true } as { blocks: string[] } },
        anchor: { kind: "region", value: { x: 1, y: 2 } }
      },
      { author: { type: "user", userId: "ada" } }
    )
    // What the schema returns is what's stored.
    expect(comment).toMatchObject({ text: "Bold claim", body: { blocks: ["*Bold* claim"] } })
    expect(comment.body).not.toHaveProperty("extra")
    expect(thread).toMatchObject({ anchor: { kind: "region", value: { x: 1, y: 2 }, version: null } })
    await expect(
      app.api.comments.reply(
        { threadId: thread.id, text: "No blocks", body: {} as never },
        { author: { type: "user", userId: "ada" } }
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" })
  })

  it("types inputs and records from the options", () => {
    const feature = comments({
      subjects: { invoice: { ...invoice, visibility: { staff: () => true } }, page: invoice },
      anchors: [elementAnchor()],
      body: null as unknown as StandardSchemaV1<unknown, { blocks: string[] }>,
      additionalFields: { thread: { priority: { type: ["low", "high"], required: false } } }
    })
    type Actions = typeof feature.actions
    type CreateInput = Parameters<Actions["createThread"]["handler"]>[0]["input"]
    expectTypeOf<CreateInput["subjectType"]>().toEqualTypeOf<"invoice" | "page">()
    expectTypeOf<NonNullable<CreateInput["visibility"]>>().toEqualTypeOf<"default" | "staff">()
    expectTypeOf<NonNullable<CreateInput["anchor"]>["kind"]>().toEqualTypeOf<"element">()
    expectTypeOf<NonNullable<CreateInput["comment"]["body"]>>().toEqualTypeOf<{ blocks: string[] }>()
    type Created = Awaited<ReturnType<Actions["createThread"]["handler"]>>
    expectTypeOf<Created["thread"]>().toEqualTypeOf<ShownThread<{ priority: "low" | "high" | null }>>()
    expectTypeOf<Created["comment"]["body"]>().toEqualTypeOf<{ blocks: string[] } | null>()
    expectTypeOf<Created["comment"]["authorType"]>().toEqualTypeOf<Comment["authorType"]>()
  })
})

describe("the types of the events' data", () => {
  it("says that dates arrive as text", () => {
    expectTypeOf<CommentsEventData["comment.created"]["comment"]["createdAt"]>().toEqualTypeOf<string>()
    expectTypeOf<CommentsEventData["thread.resolved"]["thread"]["lastActivityAt"]>().toEqualTypeOf<string>()
  })
})
