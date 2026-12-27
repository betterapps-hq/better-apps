import { fileURLToPath } from "node:url"
import { API } from "typescript/sync"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { notes, NotesError, pinBoards, unfinished } from "../../test/notes.ts"
import { createDocument } from "./document.ts"
import { readExport, statusesOf } from "./specs.ts"

const file = fileURLToPath(new URL("../../test/notes.ts", import.meta.url))
const tsconfig = fileURLToPath(new URL("../../tsconfig.json", import.meta.url))
const api = new API()
afterAll(() => api.close())

function documentOf(name: "notes" | "pinBoards" | "unfinished") {
  const { type, checker } = readExport(api, tsconfig, file, name)
  const errors = readExport(api, tsconfig, file, "NotesError")
  return createDocument({
    title: "Notes",
    description: "Keeps notes.",
    feature: { notes, pinBoards, unfinished }[name],
    type,
    statuses: statusesOf(errors.type, NotesError, errors.checker),
    checker
  })
}

const { document, problems } = documentOf("notes")
const { paths, components } = document
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const response = (name: string) => ({ $ref: `#/components/responses/${name}` })
const json = (schema: unknown) => ({ "application/json": { schema } })

describe("a feature's document", () => {
  it("has every call and route a browser can reach, and no problems", () => {
    expect(problems).toEqual([])
    const ids = Object.entries(paths).flatMap(([path, item]) =>
      Object.entries(item).map(([method, { operationId }]) => `${operationId}: ${method} ${path}`)
    )
    expect(ids).toEqual([
      "listNotes: get /api/apps/notes/notes",
      "createNote: post /api/apps/notes/notes",
      "copyNote: post /api/apps/notes/notes/{noteId}/copies",
      "shareNote: post /api/apps/notes/notes/{noteId}/shares",
      "updateNote: patch /api/apps/notes/notes/{noteId}",
      "deleteNote: delete /api/apps/notes/notes/{noteId}",
      "pinNote: put /api/apps/notes/notes/{noteId}/pin",
      "picture: get /api/apps/notes/pictures/{noteId}",
      "receive: post /inbox"
    ])
    expect(document).toMatchObject({ openapi: "3.1.1", info: { title: "Notes API", version: "latest" } })
    expect(document.tags).toEqual([{ name: "Notes" }, { name: "Pictures" }])
  })

  it("writes each shape of a call that takes one of several", () => {
    const { requestBody } = paths["/api/apps/notes/notes/{noteId}/shares"]!["post"]!
    const shape = (kind: string, field: string, description: string) => ({
      type: "object",
      properties: {
        kind: { type: "string", const: kind },
        [field]: { description, type: "string", minLength: 1, maxLength: 100 }
      },
      required: ["kind", field]
    })
    expect(requestBody).toEqual({
      required: true,
      content: json({
        anyOf: [
          shape("person", "userId", "Who to share it with."),
          shape("team", "teamId", "The team that can see it."),
          // It has the same fields as a person, and its own text.
          shape("guest", "userId", "Their id among the guests.")
        ]
      })
    })
  })

  it("puts a GET's input in its query, as its address carries it", () => {
    const { summary, description, parameters, requestBody, responses } = paths["/api/apps/notes/notes"]!["get"]!
    expect([summary, description, requestBody]).toEqual(["Lists the notes.", "The newest comes first.", undefined])
    const color = { type: "string", enum: ["red", "blue"] }
    expect(parameters).toEqual([
      {
        name: "search",
        in: "query",
        description: "Only the ones with this text.",
        schema: { type: "string", minLength: 1, maxLength: 100 }
      },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
      { name: "color", in: "query", schema: { type: "array", items: color, maxItems: 2 } },
      {
        name: "place",
        in: "query",
        description: "Only the ones for one of these places. `none`, on its own, finds the ones without.",
        schema: {
          anyOf: [
            { type: "array", items: { type: "string", const: "none" }, minItems: 1, maxItems: 1 },
            { type: "array", items: { type: "string", enum: ["home", "work"] }, maxItems: 5 }
          ]
        }
      },
      {
        name: "folderId",
        in: "query",
        description:
          "Only the ones in this folder. `null` finds the ones in none.\n\n`null` is sent as an empty value.",
        schema: { type: ["string", "null"], minLength: 1, maxLength: 100 }
      },
      {
        name: "data",
        in: "query",
        content: json({ type: "object", propertyNames: { type: "string" }, additionalProperties: { type: "string" } })
      }
    ])
    expect(responses).toEqual({
      200: { description: "What was asked for.", content: json(ref("NotePage")) },
      400: response("InvalidInput"),
      default: response("UnexpectedError")
    })
  })

  it("refers to a type that a list adds something to, also in a named page of them", () => {
    expect(components.schemas).toHaveProperty("NotePage", {
      description: "Some of the notes.",
      type: "object",
      properties: {
        notes: {
          type: "array",
          items: {
            allOf: [
              ref("Note"),
              { type: "object", properties: { canEdit: { type: "boolean" } }, required: ["canEdit"] }
            ]
          }
        },
        cursor: { type: ["string", "null"] }
      },
      required: ["notes", "cursor"]
    })
  })

  it("answers 201 with an address for what's made, and 200 when nothing new may be", () => {
    const { parameters, requestBody, responses } = paths["/api/apps/notes/notes"]!["post"]!
    expect(parameters).toMatchObject([{ name: "Idempotency-Key", in: "header" }])
    expect(requestBody).toEqual({
      required: true,
      content: json({
        type: "object",
        properties: {
          text: { type: "string", minLength: 1, maxLength: 100 },
          remindAt: { type: "string", format: "date-time" }
        },
        required: ["text"]
      })
    })
    expect(Object.keys(responses)).toEqual(["201", "400", "413", "415", "423", "default"])
    expect(responses[201]).toMatchObject({ headers: { Location: { schema: { type: "string" } } } })
    expect(responses[423]).toMatchObject({ description: "`LOCKED`: The notebook is locked." })
    // What's always wrong with an input comes before what this call says.
    expect(responses[400]).toMatchObject({
      description: expect.stringMatching(
        /^`INVALID_INPUT`: Something is missing[^]*\n\n`INVALID_INPUT`: The text has a word/
      )
    })
    expect(Object.keys(paths["/api/apps/notes/notes/{noteId}/copies"]!["post"]!.responses)).toEqual(
      expect.arrayContaining(["200", "201"])
    )
  })

  it("asks for a body only when there's something to say, or a POST needs one", () => {
    const { patch, delete: remove } = paths["/api/apps/notes/notes/{noteId}"]!
    expect(patch).toMatchObject({ parameters: [{ name: "noteId", in: "path", required: true }] })
    expect(patch!.requestBody).toMatchObject({ required: false })
    expect(Object.keys(patch!.responses)).toEqual(["200", "204", "400", "404", "409", "413", "415", "default"])
    // The body itself can be too large, and so can what's in it.
    expect(patch!.responses[413]).toMatchObject({
      description: expect.stringMatching(
        /^`PAYLOAD_TOO_LARGE`: The body is larger[^]*\n\n`PAYLOAD_TOO_LARGE`: The text is longer than the notebook takes\.$/
      )
    })
    expect(remove!.requestBody).toBeUndefined()
    expect(Object.keys(remove!.responses)).toEqual(["204", "400", "404", "429", "default"])
    expect(paths["/api/apps/notes/notes/{noteId}/pin"]!["put"]!.requestBody).toBeUndefined()
    expect(paths["/api/apps/notes/notes/{noteId}/copies"]!["post"]!.requestBody).toEqual({
      required: true,
      content: json({ type: "object" })
    })
  })

  it("describes each named type once, as JSON carries it", () => {
    expect(Object.keys(components.schemas as object)).toEqual(["Author", "Error", "Note", "NotePage"])
    expect(components.schemas).toMatchObject({
      Note: {
        description: "Something someone wrote down.",
        properties: {
          color: { type: ["string", "null"], enum: ["blue", "red", null] },
          author: ref("Author"),
          createdAt: { type: "string", format: "date-time", description: "When it was made." },
          parent: ref("Note"),
          data: {},
          draft: {}
        },
        required: ["id", "text", "color", "author", "createdAt", "data"]
      }
    })
  })

  it("writes out a type whose name stands for several, wherever it's used", () => {
    const answerOf = (path: string, method: string, status: string) =>
      paths[`/api/apps/notes/notes/{noteId}/${path}`]![method]!.responses[status]
    expect(answerOf("pin", "put", "200")).toMatchObject({
      content: json({ type: "object", properties: { note: ref("Note") }, required: ["note"] })
    })
    expect(answerOf("copies", "post", "200")).toMatchObject({
      content: json({ type: "object", properties: { note: { anyOf: [ref("Note"), { type: "null" }] } } })
    })
  })

  it("documents a route by its `docs`", () => {
    expect(paths["/api/apps/notes/pictures/{noteId}"]!["get"]).toEqual({
      operationId: "picture",
      tags: ["Pictures"],
      summary: "Sends a note's picture.",
      parameters: [
        { name: "noteId", in: "path", description: "The note's id.", required: true, schema: { type: "string" } },
        { name: "width", in: "query", description: "How wide, in pixels.", schema: { type: "integer" } },
        {
          name: "If-None-Match",
          in: "header",
          description: "The `ETag` of the one it has.",
          schema: { type: "string" }
        }
      ],
      responses: {
        200: {
          description: "The picture.",
          headers: { ETag: { description: "Changes when the picture does.", schema: { type: "string" } } },
          content: { "image/png": { schema: {} } }
        },
        304: { description: "It has the latest one." },
        404: { description: "`NOT_FOUND`: It isn't there.", content: json(ref("Error")) },
        default: response("UnexpectedError")
      }
    })
    expect(paths["/inbox"]!["post"]).toMatchObject({
      tags: ["Notes"],
      security: [{ bearer: [] }],
      requestBody: { required: true, content: json({ type: "object", required: ["text"] }) },
      responses: { 401: { headers: { "WWW-Authenticate": { schema: { type: "string" } } } } }
    })
    expect(components.securitySchemes).toEqual({
      bearer: { type: "http", scheme: "bearer", description: "The inbox's token." }
    })
  })

  it("names what's missing from the code", () => {
    expect(documentOf("pinBoards").problems).toEqual([
      'pinBoards has an action and a route called "get". Rename one of them.'
    ])
    expect(documentOf("unfinished").problems).toEqual([
      "unfinished.silent has no description. Say what it's for in a doc comment on it.",
      "unfinished.wrong has a @throws with \"MISSPELLED\", which isn't one of the feature's error codes.",
      "unfinished.wrong has a @throws NOT_FOUND that doesn't say when.",
      "unfinished.unmoved has no address. Give it a method and a path in the feature's `http`.",
      'The unfinished route "bare" has no docs. Say what it takes and answers in its `docs`.'
    ])
  })

  it("writes the address of a feature named after its one main thing", () => {
    const { paths: boards, tags } = documentOf("pinBoards").document
    expect(Object.keys(boards)).toEqual([
      "/api/apps/pin-boards",
      "/api/apps/pin-boards/{boardId}",
      "/api/apps/pin-boards/subjects/{subjectType}/{subjectId}/top-pins",
      "/boards/{boardId}"
    ])
    expect(tags).toEqual([{ name: "Notes" }, { name: "Top pins" }])
  })

  it("says how a header carries JSON, and that a limit has a header of its own", () => {
    const { parameters, responses } = paths["/api/apps/notes/notes/{noteId}"]!["delete"]!
    expect(parameters?.find(({ in: place }) => place === "header")).toEqual({
      name: "Shown-Author",
      in: "header",
      description: "Sent as JSON, with every character outside printable ASCII written as `\\uXXXX`.",
      content: json({
        type: "object",
        properties: { name: { type: "string", minLength: 1, maxLength: 100 } },
        required: ["name"]
      })
    })
    expect(responses[429]).toMatchObject({ headers: { "Retry-After": { schema: { type: "integer" } } } })
  })

  it("leaves out what only server code can send", () => {
    const { requestBody } = paths["/api/apps/notes/notes"]!["post"]!
    const { schema } = requestBody!.content["application/json"]!
    expect(Object.keys(schema.properties ?? {})).toEqual(["text", "remindAt"])
  })
})
