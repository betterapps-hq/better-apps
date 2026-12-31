import type { DatabaseSchema, FeatureSchema } from "@better-apps/core"

export const testTables = {
  comment: {
    fields: {
      subjectId: { type: "string", required: true },
      body: { type: "string", required: true },
      authorName: { type: "string", required: false, fieldName: "author" },
      score: { type: "number", required: true, defaultValue: 0 },
      views: { type: "number", required: false, bigint: true },
      pinned: { type: "boolean", required: true, defaultValue: false },
      tags: { type: "string[]", required: false },
      metadata: { type: "json", required: false },
      createdAt: { type: "date", required: true, defaultValue: () => new Date() },
      updatedAt: { type: "date", required: false, onUpdate: () => new Date() }
    }
  },
  reaction: {
    fields: {
      commentId: { type: "string", required: true, references: { model: "comment", field: "id" } },
      emoji: { type: "string", required: true },
      place: { type: "number", required: false }
    },
    indexes: [{ fields: ["commentId", "place"], unique: true }]
  }
} as const satisfies FeatureSchema

/** The two tables used by the adapter contract tests, with no application-specific prefix. */
export const adapterTestSchema: DatabaseSchema = Object.fromEntries(
  Object.entries(testTables).map(([model, table]) => [model, { ...table, modelName: model }])
)
