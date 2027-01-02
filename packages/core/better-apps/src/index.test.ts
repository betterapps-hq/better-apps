import { describe, expect, it } from "vite-plus/test"
import { createDatabaseAdapter, defineFeature, eventModel, getFeatureTables, type DatabaseAdapter } from "./index"

const comments = defineFeature({
  id: "comments",
  schema: {
    comment: {
      fields: {
        subjectType: { type: "string", required: true },
        subjectId: { type: "string", required: true },
        body: { type: "string", required: true },
        createdAt: { type: "date", required: true }
      },
      indexes: [{ fields: ["subjectType", "subjectId"] }]
    }
  }
})

describe("getFeatureTables", () => {
  it("puts each table's feature in its model and its name, and in what its fields refer to", () => {
    const shortLinks = defineFeature({
      id: "shortLinks",
      schema: {
        link: { fields: { code: { type: "string", unique: true } } },
        linkClick: {
          fields: { linkId: { type: "string", references: { model: "link", field: "id", onDelete: "set null" } } },
          indexes: [{ fields: ["linkId"] }]
        }
      }
    })
    expect(getFeatureTables([shortLinks, comments])).toMatchObject({
      "shortLinks.link": { modelName: "btapShortLinksLink", fields: { code: { type: "string", unique: true } } },
      "shortLinks.linkClick": {
        modelName: "btapShortLinksLinkClick",
        fields: { linkId: { references: { model: "shortLinks.link", field: "id", onDelete: "set null" } } },
        indexes: [{ fields: ["linkId"] }]
      },
      "comments.comment": { modelName: "btapCommentsComment" }
    })
    // The feature's own definition is left alone.
    expect(shortLinks.schema.linkClick.fields.linkId.references.model).toBe("link")
  })

  it("lets features have tables of the same name", () => {
    const eventOf = (id: string) => defineFeature({ id, schema: { event: { fields: {} } } })
    expect(Object.values(getFeatureTables([eventOf("scheduling"), eventOf("webhooks")]))).toMatchObject([
      { modelName: "btapSchedulingEvent" },
      { modelName: "btapWebhooksEvent" },
      { modelName: "btapEvent" }
    ])
  })

  it("adds the core's events, also when nothing listens to any yet", () => {
    const { [eventModel]: events, ...others } = getFeatureTables([defineFeature({ id: "collaboration" })])
    expect(others).toEqual({})
    expect(events?.modelName).toBe("btapEvent")
    expect(Object.keys(events?.fields ?? {})).toEqual([
      "feature",
      "type",
      "data",
      "actor",
      "author",
      "silent",
      "createdAt",
      "availableAt",
      "attempts",
      "retryFor",
      "lastError"
    ])
    expect(events?.fields.retryFor).toMatchObject({ type: "json", required: false })
  })

  it("rejects duplicate feature ids", () => {
    expect(() => getFeatureTables([comments, comments])).toThrow('"comments" feature is registered more than once')
  })

  it("rejects two tables that the database would call the same", () => {
    const short = defineFeature({ id: "short", schema: { linksLink: { fields: {} } } })
    const shortLinks = defineFeature({ id: "short-links", schema: { link: { fields: {} } } })
    expect(() => getFeatureTables([short, shortLinks])).toThrow(
      'The "short.linksLink" and "short-links.link" tables would both be called "btap_short_links_link" in the database.'
    )
  })

  it.each(["Note", "short_note", "2nd", "note-pad"])("rejects a table called %s, which isn't camelCase", (table) => {
    const notes = defineFeature({ id: "notes", schema: { [table]: { fields: {} } } })
    expect(() => getFeatureTables([notes])).toThrow(`The "notes" feature's "${table}" table needs a name in camelCase`)
  })

  it("rejects a reference to a table the feature doesn't have, such as another feature's", () => {
    const references = { model: "comment", field: "id" }
    const notes = defineFeature({
      id: "notes",
      schema: { note: { fields: { commentId: { type: "string", references } } } }
    })
    expect(() => getFeatureTables([comments, notes])).toThrow(
      'The "notes" feature\'s "note" table refers to a "comment" table, which the feature doesn\'t have.'
    )
  })
})

describe("createDatabaseAdapter", () => {
  it("creates the adapter with the features' tables", () => {
    const adapter = { id: "test" } as DatabaseAdapter
    let tables: string[] = []
    const database = ({ schema }: { schema: Record<string, unknown> }) => {
      tables = Object.keys(schema)
      return adapter
    }
    expect(createDatabaseAdapter({ database, features: [comments] })).toBe(adapter)
    expect(tables).toEqual(["comments.comment", eventModel])
  })
})
