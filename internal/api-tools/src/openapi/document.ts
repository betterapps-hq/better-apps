// Makes a feature's OpenAPI document from its actions, its routes and their types.
import {
  featureSegment,
  type HeaderField,
  type ActionDefinition,
  type ActionHttp,
  type BetterAppsFeature,
  type RouteDefinition
} from "better-apps"
import type { Checker, Symbol, Type } from "typescript/sync"
import { addDocs, asList, fieldsOf, toJsonSchema, withoutFields, type InputField } from "./inputReader.ts"
import {
  components,
  error,
  errorBody,
  jsonOf,
  type OpenApiDocument,
  type Operation,
  type Parameter,
  type Response
} from "./openApi.ts"
import { createTypeReader, isOptional, optionsOf, readDocs, type Docs } from "./typeReader.ts"

/** What a document is made from. */
export interface DocumentSource {
  /** The feature's name for readers, such as `Approval workflows`. */
  title: string
  /** What the feature is for, in one sentence. */
  description: string
  feature: BetterAppsFeature
  /** The feature's type, whose doc comments say what each call is for. */
  type: Type
  /** The status of each error code the feature can answer with. */
  statuses: ReadonlyMap<string, number>
  checker: Checker
}

/** Where core answers a feature's actions, unless the app moves it with `basePath`. */
const basePath = "/api/apps"

/** A header's name as people write it, such as `Idempotency-Key`. */
const headerName = (name: string) => name.replace(/(^|-)[a-z]/g, (letter) => letter.toUpperCase())
const templateOf = (path: string) => path.replace(/:([^/]+)/g, "{$1}")
const paramsOf = (path: string) => [...path.matchAll(/:([^/]+)/g)].map(([, name = ""]) => name)
/**
 * What an address below a feature's is about: its first part, such as `Event types` for `/event-types/:eventTypeId`. One
 * without a first part of its own, such as `/:domainId`, is about the feature's main thing. One below a record of the
 * app's is about what the record has there.
 */
const tagOf = (path: string, title: string) => {
  const [, part = ""] = path.replace(/^\/subjects\/:\w+\/:\w+/, "").split("/")
  return part === "" || part.startsWith(":") ? title : part.charAt(0).toUpperCase() + part.slice(1).replaceAll("-", " ")
}

function toParameter(name: string, place: Parameter["in"], { schema, isRequired }: InputField): Parameter {
  const { description, ...rest } = schema
  return {
    name,
    in: place,
    ...(description !== undefined && { description }),
    ...((isRequired || place === "path") && { required: true as const }),
    schema: rest
  }
}

/** A `GET`'s or `DELETE`'s field as its address carries it. */
function toQuery(name: string, field: InputField, http: ActionHttp): Parameter {
  const kind = http.query && Object.hasOwn(http.query, name) ? http.query[name] : undefined
  const parameter = toParameter(name, "query", kind === "list" ? { ...field, schema: asList(field.schema) } : field)
  const { schema = {}, ...rest } = parameter
  switch (kind) {
    case "json":
      return { ...rest, content: jsonOf(schema) }
    case "nullable":
      return withNote(parameter, "`null` is sent as an empty value.")
    default:
      return parameter
  }
}

/** Adds to what a field is for how its value is sent. */
const withNote = <Described extends { description?: string }>(described: Described, note: string): Described => ({
  ...described,
  description: described.description ? `${described.description}\n\n${note}` : note
})

/** A field that travels in a header, as text or as JSON. */
function toHeader(header: HeaderField, field: InputField): Parameter {
  if (typeof header === "string") {
    return toParameter(headerName(header), "header", field)
  }
  const { schema = {}, ...rest } = toParameter(headerName(header.name), "header", field)
  const encoding = "Sent as JSON, with every character outside printable ASCII written as `\\uXXXX`."
  return { ...withNote(rest, encoding), content: jsonOf(schema) }
}

const retryAfter = {
  "Retry-After": { description: "How many seconds to wait, when the app knows.", schema: { type: "integer" } }
}
const challenge = {
  "WWW-Authenticate": {
    description: '`Bearer`, with `error="invalid_token"` when a token was sent and it\'s wrong.',
    schema: { type: "string" }
  }
}

/** The answers for the errors a doc comment names, by status, each with its codes and when they come. */
function toErrors(docs: Docs, statuses: ReadonlyMap<string, number>, isBearer = false): Record<string, Response> {
  const lines = new Map<number, string[]>()
  for (const { code, reason } of docs.throws) {
    const status = statuses.get(code)
    if (status !== undefined) {
      lines.set(status, [...(lines.get(status) ?? []), `\`${code}\`: ${reason}`])
    }
  }
  return Object.fromEntries(
    [...lines].map(([status, texts]) => [
      status,
      {
        description: texts.join("\n\n"),
        ...(status === 429 && { headers: retryAfter }),
        ...(status === 401 && isBearer && { headers: challenge }),
        content: errorBody
      }
    ])
  )
}

/** An answer that many calls share, with what this call says about it added. */
const withShared = (name: keyof typeof components.responses, own: Response | undefined) =>
  own ? { ...own, description: `${components.responses[name].description}\n\n${own.description}` } : error(name)

/** Makes the document, or lists what's missing from the feature's code. */
export function createDocument(source: DocumentSource): { document: OpenApiDocument; problems: string[] } {
  const { title, description, feature, type, statuses, checker } = source
  const reader = createTypeReader(checker)
  const problems = new Set<string>()
  /** Where the feature's actions answer. */
  const own = `${basePath}/${featureSegment(feature.id)}`
  let bearer: string | undefined

  const member = (name: "actions" | "routes") => {
    const symbol = type.getProperty(name)
    return symbol ? checker.getTypeOfSymbol(symbol) : undefined
  }

  /** What the doc comment on a call or route says, or a problem when it says too little. */
  function read(symbol: Symbol | undefined, what: string): Docs {
    const docs = symbol ? readDocs(symbol, checker) : { paragraphs: [], throws: [] }
    if (docs.paragraphs.length === 0) {
      problems.add(`${what} has no description. Say what it's for in a doc comment on it.`)
    }
    for (const { code, reason } of docs.throws) {
      if (!statuses.has(code)) {
        problems.add(`${what} has a @throws with "${code}", which isn't one of the feature's error codes.`)
      } else if (reason === "") {
        problems.add(`${what} has a @throws ${code} that doesn't say when.`)
      }
    }
    return docs
  }

  const textOf = ({ paragraphs: [summary = "", ...rest] }: Docs) => ({
    summary,
    ...(rest.length > 0 && { description: rest.join("\n\n") })
  })

  /** Whether an output always names what a call made, so it always answers 201. */
  function isAlwaysNamed(output: Type, created: string): boolean {
    return paramsOf(created).every((keys) => {
      let current: Type | undefined = output
      for (const key of keys.split(".")) {
        const symbol: Symbol | undefined = current.getProperty(key)
        current = symbol && checker.getTypeOfSymbol(symbol)
        if (
          !current ||
          isOptional(current) ||
          optionsOf(current).some((option) => reader.read(option)?.type === "null")
        ) {
          return false
        }
      }
      return true
    })
  }

  function toAnswers(http: ActionHttp, output: Type): Record<string, Response> {
    const schema = reader.read(output)
    const answers: Record<string, Response> = {}
    const done = http.method === "GET" ? "What was asked for." : "It's done."
    if (schema && http.created !== undefined) {
      answers[201] = {
        description: "It's made. `Location` has its address.",
        headers: { Location: { description: "Where to read what was made.", schema: { type: "string" } } },
        content: jsonOf(schema)
      }
    }
    if (schema && (http.created === undefined || !isAlwaysNamed(output, http.created))) {
      answers[200] = {
        description: http.created === undefined ? done : "It's done, and nothing new was made.",
        content: jsonOf(schema)
      }
    }
    if (isOptional(output)) {
      answers[204] = { description: "It's done, and there's nothing to return." }
    }
    return answers
  }

  function toOperation(name: string, action: ActionDefinition, http: ActionHttp, symbol: Symbol): Operation {
    const docs = read(symbol, `${feature.id}.${name}`)
    const definition = checker.getTypeOfSymbol(symbol)
    const member = (key: string, of: Type = definition) => {
      const found = of.getProperty(key)
      return found && optionsOf(checker.getTypeOfSymbol(found))[0]
    }
    const [handler] = member("handler")?.getCallSignatures() ?? []
    const output = handler && checker.getAwaitedType(handler.getReturnType())
    if (!output) {
      throw new Error(`${feature.id}.${name} has no type for what it returns.`)
    }
    const standard = member("input")?.getProperty("~standard")
    const given = standard && member("types", checker.getTypeOfSymbol(standard))?.getProperty("input")
    // All of its shapes, for a call that takes one of several.
    const input = action.input
      ? addDocs(toJsonSchema(action.input), given ? [checker.getTypeOfSymbol(given)] : [], checker)
      : {}
    const fields = fieldsOf(input)
    const take = (field: string): InputField => fields.get(field) ?? { schema: { type: "string" }, isRequired: false }
    const inPath = paramsOf(http.path)
    const inHeaders = Object.entries(http.headers ?? {})
    const placed = new Set([...inPath, ...inHeaders.map(([field]) => field)])
    const readsAddress = http.method === "GET" || http.method === "DELETE"
    const parameters = [
      ...inPath.map((field) => toParameter(field, "path", take(field))),
      ...(readsAddress
        ? [...fields].filter(([field]) => !placed.has(field)).map(([field, value]) => toQuery(field, value, http))
        : []),
      ...inHeaders.map(([field, header]) => toHeader(header, take(field)))
    ]
    const body = readsAddress ? null : withoutFields(input, placed)
    // A `POST` has to be JSON even when it has nothing to say, so another site's form can't send it.
    const sent = body ?? (http.method === "POST" ? { type: "object" } : null)
    const isBodyNeeded =
      http.method === "POST" || (sent !== null && !(sent.anyOf ?? [sent]).some((one) => !one.required))
    const errors = toErrors(docs, statuses)
    return {
      operationId: name,
      tags: [tagOf(http.path, title)],
      ...textOf(docs),
      ...(parameters.length > 0 && { parameters }),
      ...(sent && { requestBody: { required: isBodyNeeded, content: jsonOf(sent) } }),
      responses: {
        ...toAnswers(http, output),
        ...errors,
        ...(action.input && { 400: withShared("InvalidInput", errors[400]) }),
        ...(sent && { 413: withShared("PayloadTooLarge", errors[413]), 415: error("UnsupportedMediaType") }),
        default: error("UnexpectedError")
      }
    }
  }

  function toRouteOperation(
    name: string,
    { path, docs: contract }: RouteDefinition,
    symbol: Symbol | undefined
  ): Operation {
    const what = `The ${feature.id} route "${name}"`
    const docs = read(symbol, what)
    if (!contract) {
      problems.add(`${what} has no docs. Say what it takes and answers in its \`docs\`.`)
    }
    const { params = {}, query = {}, headers = {}, body, answers = {} } = contract ?? {}
    const toField =
      (place: Parameter["in"]) =>
      ([field, given]: [string, NonNullable<typeof query>[string]]) =>
        toParameter(field, place, {
          schema: {
            ...(given.schema ? toJsonSchema(given.schema) : { type: "string" }),
            description: given.description
          },
          isRequired: given.required === true
        })
    const contentOf = ({ type: media, schema }: NonNullable<typeof body>) => ({
      [media]: { schema: schema ? toJsonSchema(schema) : {} }
    })
    const parameters = [
      ...paramsOf(path).map((field) =>
        Object.hasOwn(params, field)
          ? toField("path")([field, params[field]!])
          : toParameter(field, "path", { schema: { type: "string" }, isRequired: true })
      ),
      ...Object.entries(query).map(toField("query")),
      ...Object.entries(headers).map(toField("header"))
    ]
    bearer ??= contract?.bearer
    return {
      operationId: name,
      tags: [path.startsWith(`${own}/`) ? tagOf(path.slice(own.length), title) : title],
      ...textOf(docs),
      ...(contract?.bearer !== undefined && { security: [{ bearer: [] }] }),
      ...(parameters.length > 0 && { parameters }),
      ...(body && {
        requestBody: {
          ...(body.description !== undefined && { description: body.description }),
          required: true,
          content: contentOf(body)
        }
      }),
      responses: {
        ...Object.fromEntries(
          Object.entries(answers).map(([status, answer]) => [
            status,
            {
              description: answer.description,
              ...(answer.headers && {
                headers: Object.fromEntries(
                  Object.entries(answer.headers).map(([header, text]) => [
                    header,
                    { description: text, schema: { type: "string" } }
                  ])
                )
              }),
              ...(answer.body && { content: contentOf(answer.body) })
            }
          ])
        ),
        ...toErrors(docs, statuses, contract?.bearer !== undefined),
        default: error("UnexpectedError")
      }
    }
  }

  function toPaths(): OpenApiDocument["paths"] {
    const paths: OpenApiDocument["paths"] = {}
    const names = new Set<string>()
    const add = (path: string, method: string, operation: Operation) => {
      if (names.has(operation.operationId)) {
        problems.add(`${feature.id} has an action and a route called "${operation.operationId}". Rename one of them.`)
      }
      names.add(operation.operationId)
      const item = (paths[templateOf(path)] ??= {})
      item[method.toLowerCase()] = operation
    }
    const actions = member("actions")
    for (const [name, action] of Object.entries(feature.actions ?? {})) {
      const http = feature.http?.[name]
      const symbol = actions?.getProperty(name)
      if (action.serverOnly) {
        continue
      }
      if (!http || !symbol) {
        problems.add(`${feature.id}.${name} has no address. Give it a method and a path in the feature's \`http\`.`)
        continue
      }
      add(`${own}${http.path === "/" ? "" : http.path}`, http.method, toOperation(name, action, http, symbol))
    }
    const routes = member("routes")
    for (const [name, route] of Object.entries(feature.routes ?? {})) {
      add(route.path, route.method, toRouteOperation(name, route, routes?.getProperty(name)))
    }
    return paths
  }

  // The first time finds the named types, so the second can refer to one wherever it's a part of something larger.
  toPaths()
  reader.restart()
  const paths = toPaths()
  const taken = Object.keys(reader.schemas).find((name) => Object.hasOwn(components.schemas, name))
  if (taken !== undefined) {
    throw new Error(`${feature.id} has a type named ${taken}, which is the name of a shared schema. Rename it.`)
  }
  const schemas = Object.entries({ ...components.schemas, ...reader.schemas }).sort(([a], [b]) =>
    a.localeCompare(b, "en")
  )
  const tags = [...new Set(Object.values(paths).flatMap((item) => Object.values(item).flatMap(({ tags: own }) => own)))]
  return {
    problems: [...problems],
    document: {
      openapi: "3.1.1",
      info: {
        title: `${title} API`,
        description: [
          description,
          "A call acts for whoever the app finds in the request, such as by its session cookie. Without anyone, it acts for a visitor who isn't signed in.",
          "Dates are ISO 8601 text, such as `2027-01-05T09:00:00Z`. In a query, repeat a field to send a list.",
          "Every error has the same body, with a `code` for programs and a `message` for people. An address that doesn't take a method answers 405 `METHOD_NOT_ALLOWED`, with the ones it does take in `Allow`.",
          `The id of an operation is its name in code, such as \`client.${feature.id}\` in a browser and \`app.api.${feature.id}\` on the server.`
        ].join("\n\n"),
        version: "latest"
      },
      servers: [
        {
          url: "https://{app}",
          description:
            "An app that uses the feature. Its calls are under `/api/apps`, unless the app sets another `basePath`.",
          variables: { app: { default: "app.example.com", description: "The app's own host." } }
        }
      ],
      tags: tags.map((name) => ({ name })),
      paths,
      components: {
        schemas: Object.fromEntries(schemas),
        responses: components.responses,
        ...(bearer !== undefined && {
          securitySchemes: { bearer: { type: "http", scheme: "bearer", description: bearer } }
        })
      }
    }
  }
}
