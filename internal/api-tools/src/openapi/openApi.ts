// The parts of an OpenAPI document, and what every feature's document shares.
import type { JsonSchema } from "./jsonSchema.ts"

export interface MediaType {
  schema: JsonSchema
}
export interface Header {
  description: string
  schema: JsonSchema
}
export interface Response {
  description: string
  headers?: Record<string, Header>
  content?: Record<string, MediaType>
}
export interface Parameter {
  name: string
  in: "path" | "query" | "header"
  description?: string
  required?: true
  schema?: JsonSchema
  content?: Record<string, MediaType>
}
export interface Ref {
  $ref: string
}
export interface Operation {
  operationId: string
  tags: string[]
  summary: string
  description?: string
  security?: Record<string, string[]>[]
  parameters?: Parameter[]
  requestBody?: { description?: string; required: boolean; content: Record<string, MediaType> }
  responses: Record<string, Response | Ref>
}

/** An OpenAPI 3.1 document. */
export interface OpenApiDocument {
  openapi: string
  info: { title: string; description: string; version: string }
  servers: { url: string; description: string; variables: Record<string, { default: string; description: string }> }[]
  tags: { name: string }[]
  paths: Record<string, Record<string, Operation>>
  components: Record<string, unknown>
}

const json = "application/json"
export const error = (name: string): Ref => ({ $ref: `#/components/responses/${name}` })
export const jsonOf = (schema: JsonSchema) => ({ [json]: { schema } })
export const errorBody = jsonOf({ $ref: "#/components/schemas/Error" })

export const components = {
  schemas: {
    Error: {
      description: "What every error answers with.",
      type: "object",
      properties: {
        error: {
          type: "object",
          properties: {
            code: { type: "string", description: "Says what went wrong, for code to act on, such as `NOT_FOUND`." },
            message: { type: "string", description: "Says what went wrong, for a person to read." },
            issues: {
              type: "array",
              description: "What's wrong, one for each problem, such as a field of the input.",
              items: {
                type: "object",
                properties: {
                  message: { type: "string" },
                  path: {
                    type: "array",
                    description: 'Where the problem is, such as `["hosts", 0, "userId"]`.',
                    items: { type: ["string", "integer"] }
                  },
                  reason: {
                    type: "string",
                    description: "The kind of problem, for code to act on, where the call's errors name them."
                  }
                },
                required: ["message"]
              }
            }
          },
          required: ["code", "message"]
        }
      },
      required: ["error"]
    }
  },
  responses: {
    InvalidInput: {
      description: "`INVALID_INPUT`: Something is missing or wrong. When it's about a field, `issues` says which.",
      content: errorBody
    },
    PayloadTooLarge: {
      description:
        "`PAYLOAD_TOO_LARGE`: The body is larger than the app allows, which is 1 MiB unless it says otherwise.",
      content: errorBody
    },
    UnsupportedMediaType: {
      description: "`UNSUPPORTED_MEDIA_TYPE`: The body isn't sent as `application/json`.",
      content: errorBody
    },
    UnexpectedError: {
      description:
        "Any other error, such as `INTERNAL_ERROR` with status 500, or `REJECTED_BY_HOOK` or a code of its own when the app's own rules refuse the call.",
      content: errorBody
    }
  }
} satisfies { schemas: Record<string, JsonSchema>; responses: Record<string, Response> }
