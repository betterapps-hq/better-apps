import assert from "node:assert/strict"
import type { DatabaseAdapter, DatabaseSchema, FieldValue, Row } from "@better-apps/core"
import { adapterTestSchema, testTables } from "../src/schema.js"

const comment = () => ({
  subjectId: "post",
  body: "Hi",
  metadata: { level: 1 },
  tags: ["news"],
  pinned: true,
  createdAt: new Date("2026-04-15T12:00:00Z")
})

// Each callback must see the decoded value. Return values that would change if decoded again.
function transform(decoded: FieldValue, result: FieldValue) {
  return {
    output(value: FieldValue) {
      assert.deepEqual(value, decoded)
      return result
    }
  }
}

const fields = testTables.comment.fields
const schema: DatabaseSchema = {
  ...adapterTestSchema,
  comment: {
    modelName: "comment",
    fields: {
      ...fields,
      metadata: { ...fields.metadata, transform: transform({ level: 1 }, "123") },
      tags: { ...fields.tags, transform: transform(["news"], '["display"]') },
      pinned: { ...fields.pinned, transform: transform(true, 0) },
      createdAt: { ...fields.createdAt, transform: transform(new Date("2026-04-15T12:00:00Z"), "2026-04-15") }
    }
  }
}
const expected = { metadata: "123", tags: '["display"]', pinned: 0, createdAt: "2026-04-15" }

function checkFields({ metadata, tags, pinned, createdAt }: Row) {
  assert.deepEqual({ metadata, tags, pinned, createdAt }, expected)
}

export function outputTransformTests(
  test: (name: string, run: () => Promise<void>) => unknown,
  open: (schema: DatabaseSchema) => DatabaseAdapter
) {
  test("output transforms receive decoded fields and keep their results on create and read", async () => {
    const db = open(schema)
    const model = "comment"
    const created = await db.create<{ id: string }>({ model, data: comment() })
    checkFields(created)
    const row = await db.findOne({ model, where: [{ field: "id", value: created.id }], select: Object.keys(expected) })
    assert.deepEqual(row, expected)
  })

  test("output transforms receive decoded fields and keep their results on joined rows", async () => {
    const db = open(schema)
    const { id } = await db.create<{ id: string }>({ model: "comment", data: comment() })
    await db.create({ model: "reaction", data: { commentId: id, emoji: "yes" } })
    const row = await db.findOne<{ comment: Row }>({
      model: "reaction",
      where: [{ field: "commentId", value: id }],
      join: { comment: true }
    })
    assert.ok(row?.comment)
    checkFields(row.comment)
  })
}
