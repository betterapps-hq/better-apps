// Reads what a call answers from its TypeScript type, as JSON carries it: a `Date` is text, and a function is left out.
import { SymbolFlags, type Checker, type Symbol, type Type } from "typescript/sync"
import { anyOf, textIn, type JsonSchema } from "./jsonSchema.ts"

/** What a doc comment says: its text by paragraph, and the errors its `@throws` tags name. */
export interface Docs {
  paragraphs: string[]
  throws: { code: string; reason: string }[]
}

export interface TypeReader {
  /** A value's schema, or `null` for one JSON leaves out. Types with a name go into `schemas`. */
  read(type: Type): JsonSchema | null
  /** The schemas of the named types that were read, by name. */
  schemas: Record<string, JsonSchema>
  /** Empties `schemas`, and keeps what's known about the names, so types read again can refer to all of them. */
  restart(): void
}

const isIntrinsic = (type: Type, ...names: string[]) => type.isIntrinsicType() && names.includes(type.intrinsicName)
const isNothing = (type: Type) => isIntrinsic(type, "undefined", "void")

/** The types a value can have, without `undefined`. */
export const optionsOf = (type: Type): readonly Type[] =>
  (type.isUnionType() ? type.getTypes() : [type]).filter((option) => !isNothing(option))

/** Whether a value can be left out. */
export const isOptional = (type: Type): boolean =>
  isNothing(type) || (type.isUnionType() && type.getTypes().some(isNothing))

/** Whether a field has a `?`. When it's `unknown`, that's the only sign that it can be left out. */
// oxlint-disable-next-line no-bitwise -- A symbol's flags are bits.
const isMarkedOptional = ({ flags }: Symbol) => (flags & SymbolFlags.Optional) !== 0

const oneLine = (text: string) =>
  text
    .replace(/\{@link(?:code|plain)?\s+([^}|\s]+)[^}]*\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim()

export function readDocs(symbol: Symbol, checker: Checker): Docs {
  return {
    paragraphs: symbol
      .getDocumentationComment(checker)
      .split(/\n\s*\n/)
      .map(oneLine)
      .filter((text) => text !== ""),
    throws: symbol
      .getJsDocTags(checker)
      .filter(({ name }) => name === "throws")
      .map(({ text = "" }) => {
        const [code = "", ...reason] = oneLine(text).split(" ")
        return { code, reason: reason.join(" ") }
      })
  }
}

export const describe = (symbol: Symbol, checker: Checker): { description?: string } => {
  const { paragraphs } = readDocs(symbol, checker)
  return paragraphs.length > 0 ? { description: paragraphs.join("\n\n") } : {}
}

/** The items of a list or a tuple, one type for each place, or `null` for anything else. */
export function itemsOf(type: Type, checker: Checker): readonly Type[] | null {
  return type.isTypeReference() && (checker.isArrayType(type) || checker.isTupleType(type))
    ? checker.getTypeArguments(type)
    : null
}

/** Whether a symbol is TypeScript's own, such as `Date` or `Record`. */
const isBuiltIn = (symbol: Symbol) => symbol.declarations.some(({ path }) => /(^|[\\/])lib\.[\w.]+\.d\.ts$/.test(path))

const withoutText = (key: string, value: unknown) =>
  key === "description" && typeof value === "string" ? undefined : value

export function createTypeReader(checker: Checker): TypeReader {
  const schemas: Record<string, JsonSchema> = {}
  const names = new Map<string, Type>()
  const contents = new Map<number | string, string>()
  /** Names that stand for several types, such as `Page<Item>` with other items. They're written out where they're used. */
  const shared = new Set<string>()

  function nameOf(type: Type): Symbol | undefined {
    const symbol = type.getAliasSymbol() ?? (type.isClassOrInterface() ? type.getSymbol() : undefined)
    return symbol && !isBuiltIn(symbol) && !shared.has(symbol.name) ? symbol : undefined
  }

  function readNamed(symbol: Symbol, type: Type): JsonSchema {
    const { name } = symbol
    const known = names.get(name)
    if (known && known.id !== type.id) {
      if (known.getAliasSymbol()?.id === symbol.id) {
        shared.add(name)
        names.delete(name)
        return readShape(type) ?? {}
      }
      throw new Error(
        `Two types are named ${name}: ${checker.typeToString(known)} and ${checker.typeToString(type)}. Name one of them apart.`
      )
    }
    names.set(name, type)
    if (!schemas[name]) {
      // Filled in below. It's there first, so a type that holds itself ends.
      const schema: JsonSchema = (schemas[name] = {})
      Object.assign(schema, describe(symbol, checker), readShape(type))
    }
    return { $ref: `#/components/schemas/${name}` }
  }

  /**
   * What a part of an intersection holds, to compare it by. TypeScript can make the same one more than once, and copies
   * it into a declaration without its comments.
   */
  function contentOf(part: Type): string {
    const known = contents.get(part.id)
    if (known !== undefined) {
      return known
    }
    // Until it's read, it's only the same as itself. A page of `Event & { viewer: Viewer }` gets here while it's read.
    contents.set(part.id, `${part.id}`)
    const content = JSON.stringify(readObject(part), withoutText)
    contents.set(part.id, content)
    return content
  }

  /** The largest named type that's a part of this one, such as an event in `ScheduledEvent & { viewer: Viewer }`. */
  function basisOf(type: Type): { symbol: Symbol; basis: Type; parts: readonly Type[] } | null {
    if (!type.isIntersectionType()) {
      return null
    }
    const partsOf = (of: Type) => (of.isIntersectionType() ? of.getTypes() : [of])
    const parts = partsOf(type)
    const own = new Set(parts.map(contentOf))
    const [largest] = [...names.values()]
      .filter((named) => named.id !== type.id && (named.isIntersectionType() || named.isObjectType()))
      .map((named) => ({ named, taken: new Set(partsOf(named).map(contentOf)) }))
      .filter(({ taken }) => [...taken].every((content) => own.has(content)))
      .sort((a, b) => b.taken.size - a.taken.size)
    const symbol = largest && nameOf(largest.named)
    return largest && symbol
      ? { symbol, basis: largest.named, parts: parts.filter((part) => !largest.taken.has(contentOf(part))) }
      : null
  }

  function readObject(type: Type): JsonSchema {
    const basis = basisOf(type)
    if (basis) {
      const { symbol, basis: named, parts } = basis
      return { allOf: [readNamed(symbol, named), ...parts.map(readObject)] }
    }
    const properties: Record<string, JsonSchema> = {}
    const required: string[] = []
    for (const property of type.getProperties()) {
      const value = checker.getTypeOfSymbol(property)
      const schema = read(value)
      if (schema) {
        properties[property.name] = { ...schema, ...describe(property, checker) }
        if (!isOptional(value) && !isMarkedOptional(property)) {
          required.push(property.name)
        }
      }
    }
    const rest = type.getStringIndexType()
    const others = rest && read(rest)
    return {
      type: "object",
      ...(Object.keys(properties).length > 0 && { properties }),
      ...(required.length > 0 && { required }),
      ...(others && { additionalProperties: others })
    }
  }

  function readShape(type: Type): JsonSchema | null {
    if (type.isUnionType()) {
      const options = optionsOf(type).flatMap<JsonSchema>((option) => read(option) ?? [])
      return options.length > 0 ? anyOf(options) : null
    }
    const items = itemsOf(type, checker)
    if (items) {
      const schemasOf = items.map((item) => read(item) ?? {})
      return checker.isTupleType(type)
        ? { type: "array", prefixItems: schemasOf, items: false, minItems: items.length, maxItems: items.length }
        : { type: "array", items: schemasOf[0] ?? {} }
    }
    // Text with a mark on it, such as `string & {}`, is still text.
    if (type.isIntersectionType() && type.getTypes().some((part) => isIntrinsic(part, "string"))) {
      return { type: "string" }
    }
    return type.getCallSignatures().length > 0 ? null : readObject(type)
  }

  function read(type: Type): JsonSchema | null {
    if (type.isStringLiteralType()) {
      return textIn([type.value])
    }
    if (type.isBooleanLiteralType() || type.isNumberLiteralType()) {
      return { type: typeof type.value, const: type.value }
    }
    if (type.isTemplateLiteralType()) {
      return { type: "string" }
    }
    if (isIntrinsic(type, "string", "number", "boolean", "null")) {
      return { type: (type as Type & { intrinsicName: string }).intrinsicName }
    }
    // The app's own data, which can be any JSON.
    if (isIntrinsic(type, "unknown", "any") || type.getAliasSymbol()?.name === "JsonValue") {
      return {}
    }
    if (type.isIntrinsicType() && !type.isUnionType()) {
      return null
    }
    if (type.getSymbol()?.name === "Date") {
      return { type: "string", format: "date-time" }
    }
    const symbol = nameOf(type)
    return symbol ? readNamed(symbol, type) : readShape(type)
  }

  return {
    read,
    schemas,
    restart() {
      for (const name of Object.keys(schemas)) {
        delete schemas[name]
      }
    }
  }
}
