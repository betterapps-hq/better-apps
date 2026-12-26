// Reads what a call takes from its schema, with what the doc comments on its TypeScript type say about each field.
import type { StandardSchemaV1 } from "better-apps"
import type { Checker, Type } from "typescript/sync"
import { anyOf, textIn, textsOf, tidy, type JsonSchema } from "./jsonSchema.ts"
import { describe, isOptional, itemsOf, optionsOf } from "./typeReader.ts"

/** The part of a Standard Schema that says what it is as JSON Schema: https://standardschema.dev/json-schema. */
interface JsonSchemaSource {
  "~standard": {
    jsonSchema?: { input(options: { target: string; libraryOptions?: Record<string, unknown> }): JsonSchema }
  }
}

interface ZodOverride {
  zodSchema: { _zod: { def: { type: string } } }
  jsonSchema: JsonSchema
}

/** Leaves out the fields only server code can send, which a schema marks with `.meta({ serverOnly: true })`. */
function withoutServerOnly(schema: JsonSchema): JsonSchema {
  const { properties, required, items, anyOf: choices } = schema
  const kept = Object.entries(properties ?? {}).filter(([, field]) => !("serverOnly" in field))
  const names = new Set(kept.map(([name]) => name))
  return {
    ...schema,
    ...(properties && {
      properties: Object.fromEntries(kept.map(([name, field]) => [name, withoutServerOnly(field)]))
    }),
    ...(properties && required && { required: required.filter((name) => names.has(name)) }),
    ...(typeof items === "object" && { items: withoutServerOnly(items) }),
    ...(choices && { anyOf: choices.map(withoutServerOnly) })
  }
}

/** A schema's JSON Schema, for what browsers send. Dates travel as text. */
export function toJsonSchema(schema: StandardSchemaV1): JsonSchema {
  const { jsonSchema } = (schema as unknown as JsonSchemaSource)["~standard"]
  if (!jsonSchema) {
    throw new Error("Its schema can't be written as JSON Schema. Use one that can, such as zod's.")
  }
  const { default: _, ...sent } = tidy(
    jsonSchema.input({
      target: "draft-2020-12",
      libraryOptions: {
        unrepresentable: "any",
        override: ({ zodSchema, jsonSchema: made }: ZodOverride) => {
          if (zodSchema._zod.def.type === "date") {
            Object.assign(made, { type: "string", format: "date-time" })
          }
        }
      }
    })
  )
  return withoutServerOnly(sent)
}

/** The one value a type such as `"person"` stands for, or `undefined` for one with more. */
const literalOf = (type: Type) =>
  type.isStringLiteralType() || type.isNumberLiteralType() || type.isBooleanLiteralType() ? type.value : undefined

/** Adds what the doc comments of a type say to a schema's fields. `types` is what the schema's value can be. */
export function addDocs(schema: JsonSchema, types: readonly Type[], checker: Checker): JsonSchema {
  const options = types.flatMap(optionsOf)
  /** The fields with a name, from the types that have one. Some only say that they don't, as `name?: undefined`. */
  const fieldsOf = (name: string, from: readonly Type[] = options) =>
    from
      .flatMap((type) => type.getProperty(name) ?? [])
      .map((symbol) => ({ symbol, type: checker.getTypeOfSymbol(symbol) }))
      .filter(({ type }) => optionsOf(type).length > 0)
  /** Whether a type's field can have the value a schema's field always has, such as the `type` in a choice. */
  const canBe = (type: Type, name: string, { const: value }: JsonSchema) => {
    const values = fieldsOf(name, [type]).flatMap((field) => optionsOf(field.type).map(literalOf))
    return value === undefined || values.length === 0 || values.some((one) => one === undefined || one === value)
  }
  /** The types an option of a choice can be: those with all the fields it needs, when that says it. */
  const fitting = ({ required = [], properties = {} }: JsonSchema) => {
    const fits = options.filter(
      (type) =>
        required.every((name) => fieldsOf(name, [type]).length > 0) &&
        Object.entries(properties).every(([name, field]) => canBe(type, name, field)) &&
        type
          .getProperties()
          .every((field) => Object.hasOwn(properties, field.name) || isOptional(checker.getTypeOfSymbol(field)))
    )
    return fits.length > 0 ? fits : options
  }
  const items = options.flatMap((type) => itemsOf(type, checker) ?? [])
  const { properties, items: itemSchema, additionalProperties, anyOf: choices } = schema
  return {
    ...schema,
    ...(properties && {
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, field]) => {
          const fields = fieldsOf(name)
          const described = fields
            .map(({ symbol }) => describe(symbol, checker))
            .find(({ description }) => description !== undefined)
          const documented = addDocs(
            field,
            fields.map(({ type }) => type),
            checker
          )
          return [name, { ...described, ...documented }]
        })
      )
    }),
    ...(typeof itemSchema === "object" && { items: addDocs(itemSchema, items, checker) }),
    ...(typeof additionalProperties === "object" && {
      additionalProperties: addDocs(
        additionalProperties,
        options.flatMap((type) => type.getStringIndexType() ?? []),
        checker
      )
    }),
    ...(choices && {
      anyOf: choices.map((choice) => addDocs(choice, choice.properties ? fitting(choice) : types, checker))
    })
  }
}

/** One field of a call's input. */
export interface InputField {
  schema: JsonSchema
  isRequired: boolean
}

const shapesOf = (input: JsonSchema): readonly JsonSchema[] => input.anyOf ?? [input]

/** The fields of a call's input by name. Some calls take one of several shapes, and need what all of those need. */
export function fieldsOf(input: JsonSchema): Map<string, InputField> {
  const shapes = shapesOf(input)
  const names = new Set(shapes.flatMap(({ properties = {} }) => Object.keys(properties)))
  return new Map(
    [...names].map((name) => [
      name,
      {
        schema: anyOf(shapes.flatMap<JsonSchema>(({ properties = {} }) => properties[name] ?? [])),
        isRequired: shapes.every(({ required = [] }) => required.includes(name))
      }
    ])
  )
}

/** A call's input without the fields that travel in its address or a header, or `null` when nothing is left. */
export function withoutFields(input: JsonSchema, placed: ReadonlySet<string>): JsonSchema | null {
  const shapes = shapesOf(input).map(({ properties = {}, required = [], ...shape }) => {
    const kept = Object.entries(properties).filter(([name]) => !placed.has(name))
    const needed = required.filter((name) => !placed.has(name))
    return { ...shape, properties: Object.fromEntries(kept), ...(needed.length > 0 && { required: needed }) }
  })
  return shapes.some(({ properties }) => Object.keys(properties).length > 0) ? anyOf(shapes) : null
}

/** Whether one item, sent by itself, is a list that this allows already. */
function covers({ items, minItems = 0 }: JsonSchema, item: JsonSchema): boolean {
  if (typeof items !== "object" || minItems > 1) {
    return false
  }
  const texts = textsOf(item)
  const allowed = textsOf(items)
  return texts && allowed
    ? texts.every((text) => allowed.includes(text))
    : JSON.stringify(items) === JSON.stringify(item)
}

/**
 * A field that an address repeats for each item, as the list it is. The call may also take one item by itself, which
 * arrives as a list of one. What only comes alone, such as a `none` next to a list of answers, stays apart.
 */
export function asList(schema: JsonSchema): JsonSchema {
  const { description, ...rest } = schema
  const choices = rest.anyOf ?? [rest]
  const lists = choices
    .filter(({ type }) => type === "array")
    .map(({ type, items, prefixItems, ...limits }) =>
      prefixItems
        ? { type, items: anyOf(prefixItems), minItems: prefixItems.length, maxItems: prefixItems.length }
        : { type, items, ...limits }
    )
  const alone = choices
    .filter(({ type }) => type !== "array")
    .flatMap((choice) => textsOf(choice)?.map((text) => textIn([text])) ?? [choice])
    .filter((item) => !lists.some((list) => covers(list, item)))
  return {
    ...(description !== undefined && { description }),
    ...anyOf([
      ...(alone.length > 0 ? [{ type: "array", items: anyOf(alone), minItems: 1, maxItems: 1 }] : []),
      ...lists
    ])
  }
}
