/** A JSON Schema of draft 2020-12, which is what OpenAPI 3.1 describes values with. */
export interface JsonSchema {
  $ref?: string
  type?: string | string[]
  description?: string
  format?: string
  pattern?: string
  const?: unknown
  enum?: unknown[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean | JsonSchema
  propertyNames?: JsonSchema
  items?: boolean | JsonSchema
  prefixItems?: JsonSchema[]
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
  [keyword: string]: unknown
}

const isNull = (schema: JsonSchema) => schema.type === "null"

/** The texts a schema allows when it only lists them, or `null`. */
export function textsOf({ type, const: only, enum: some, ...rest }: JsonSchema): unknown[] | null {
  if (type !== "string" || Object.keys(rest).length > 0) {
    return null
  }
  return some ?? (only === undefined ? null : [only])
}

export const textIn = (texts: readonly unknown[]): JsonSchema =>
  texts.length === 1 ? { type: "string", const: texts[0] } : { type: "string", enum: [...texts] }

function orNull(schema: JsonSchema): JsonSchema {
  const { type, const: only, enum: some = only === undefined ? undefined : [only], ...rest } = schema
  return typeof type === "string"
    ? { type: [type, "null"], ...(some && { enum: [...some, null] }), ...rest }
    : { anyOf: [schema, { type: "null" }] }
}

const isOnly = (schema: JsonSchema, value: boolean) => schema.type === "boolean" && schema.const === value

/** One schema for a value that fits any of several: each once, texts in one list, and `null` next to its type. */
export function anyOf(options: readonly JsonSchema[]): JsonSchema {
  const each = options.flatMap((option) => (option.anyOf && Object.keys(option).length === 1 ? option.anyOf : [option]))
  const isEither = [true, false].every((value) => each.some((option) => isOnly(option, value)))
  const flat = isEither
    ? [...each.filter((option) => !isOnly(option, true) && !isOnly(option, false)), { type: "boolean" }]
    : each
  const texts = new Set(flat.flatMap((option) => textsOf(option) ?? []))
  const rest = flat.filter((option) => !isNull(option) && !textsOf(option))
  const all = [...(texts.size > 0 ? [textIn([...texts])] : []), ...rest]
  const [first = { type: "null" }, ...others] = [
    ...new Map(all.map((option) => [JSON.stringify(option), option])).values()
  ]
  const hasNull = flat.some(isNull)
  if (others.length === 0) {
    return hasNull && !isNull(first) ? orNull(first) : first
  }
  return { anyOf: [first, ...others, ...(hasNull ? [{ type: "null" }] : [])] }
}

const mapValues = (record: Record<string, JsonSchema>, map: (schema: JsonSchema) => JsonSchema) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]))

/**
 * Takes out what a validator adds for itself: a format's own long pattern, and the largest whole number there is. A choice
 * that a field decides is `oneOf` in a validator's schema, and is written like any other.
 */
export function tidy(schema: JsonSchema): JsonSchema {
  const { $schema: _, pattern, minimum, maximum, oneOf, anyOf: options = oneOf, ...rest } = schema
  const tidied: JsonSchema = {
    ...rest,
    ...(pattern !== undefined && rest.format === undefined && { pattern }),
    ...(minimum !== undefined && minimum !== Number.MIN_SAFE_INTEGER && { minimum }),
    ...(maximum !== undefined && maximum !== Number.MAX_SAFE_INTEGER && { maximum }),
    ...(rest.properties && { properties: mapValues(rest.properties, tidy) }),
    ...(typeof rest.additionalProperties === "object" && { additionalProperties: tidy(rest.additionalProperties) }),
    ...(typeof rest.items === "object" && { items: tidy(rest.items) }),
    ...(rest.prefixItems && { prefixItems: rest.prefixItems.map(tidy) })
  }
  return options ? { ...anyOf(options.map(tidy)), ...tidied } : tidied
}
