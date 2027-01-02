import * as Y from "yjs"
import type { Schema, RecordKey } from "./schema.js"

// Yjs 13.6.33 can follow a remote update with a local transaction deleting formatting
// markers. Those deletes have no receipt and depend on local pending edits. Keep the
// committed markers intact, just as the Yrs owner does. Isolate the pinned Yjs hook here.
export function applyCommitted(doc: Y.Doc, bytes: Uint8Array, origin: object) {
  function preserveFormatting(transaction: Y.Transaction) {
    if (transaction.origin === origin) {
      transaction._needFormattingCleanup = false
    }
  }
  doc.on("afterTransaction", preserveFormatting)
  try {
    Y.applyUpdate(doc, bytes, origin)
  } finally {
    doc.off("afterTransaction", preserveFormatting)
  }
}

export type Value = null | boolean | number | string | readonly Value[] | { readonly [key: string]: Value }
export type Attributes = Readonly<Record<string, Value>>
export type XmlInput =
  | { kind: "text"; text: string }
  | { kind: "element"; name: string; attributes?: Attributes; children: readonly XmlInput[] }
export type TextEdit = {
  readonly length: number
  insert(index: number, text: string): void
  delete(index: number, length: number): void
}
export type XmlChildren = {
  readonly length: number
  get(index: number): XmlChild | undefined
  insert(index: number, children: readonly XmlInput[]): void
  delete(index: number, length: number): void
}
export type XmlChild =
  | (TextEdit & { readonly kind: "text"; format(index: number, length: number, marks: Attributes): void })
  | (XmlChildren & {
      readonly kind: "element"
      readonly name: string
      setAttribute(name: string, value: Value): void
      removeAttribute(name: string): void
    })
export type Roots = {
  text: TextEdit
  richText: XmlChildren
  map: { get(key: string): Value | undefined; set(key: string, v: Value): void; delete(key: string): void }
  array: {
    readonly length: number
    get(index: number): Value | undefined
    insert(index: number, values: readonly Value[]): void
    delete(index: number, length: number): void
  }
}
export type Fields<S extends Schema> = { readonly [K in keyof S]: Roots[S[K]] }
export type DocumentRules<S extends Schema> = {
  /** An existing, trusted Yjs update. Provides stable item IDs for anchored content. */
  seed?: (ref: RecordKey) => Uint8Array
  initialize?(ref: RecordKey, fields: Fields<S>): void
  validate?: (ref: RecordKey, candidate: Uint8Array) => boolean | Promise<boolean>
}

function string(s: string) {
  if (typeof s !== "string" || !s.isWellFormed()) {
    throw new TypeError("Invalid Unicode string.")
  }
  return s
}
function copy(value: Value, depth = 0): Value {
  if (depth >= 64) {
    throw new RangeError("Value nested too deeply.")
  }
  if (value === null || typeof value === "boolean") {
    return value
  }
  if (typeof value === "string") {
    return string(value)
  }
  if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
    return value
  }
  if (typeof value === "object") {
    const keys = Object.keys(value)
    if (keys.some((key) => !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value"))) {
      throw new TypeError("Accessors are not supported.")
    }
    if (Array.isArray(value)) {
      if (keys.length !== value.length || keys.some((k, i) => String(i) !== k)) {
        throw new TypeError("Invalid array.")
      }
      return value.map((v) => copy(v, depth + 1))
    }
    if (Object.getPrototypeOf(value) === Object.prototype) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [string(k), copy(v, depth + 1)]))
    }
  }
  throw new TypeError("Expected a JSON value.")
}
function range(limit: number, index: number, n = 0) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(n) || n < 0 || index + n > limit) {
    throw new RangeError("Invalid document range.")
  }
}
function textRange(text: Y.Text, index: number, n = 0) {
  range(text.length, index, n)
  const s =
    text instanceof Y.XmlText
      ? text
          .toDelta()
          .map((part: { insert: string }) => part.insert)
          .join("")
      : text.toString()
  for (const at of [index, index + n]) {
    if (at > 0 && at < s.length && (s.codePointAt(at - 1) ?? 0) > 65535) {
      throw new RangeError("Invalid text boundary.")
    }
  }
}
function element(input: XmlInput, depth = 0): Y.XmlText | Y.XmlElement {
  if (depth > 64) {
    throw new RangeError("XML nested too deeply.")
  }
  if (input.kind === "text") {
    return new Y.XmlText(string(input.text))
  }
  const node = new Y.XmlElement(string(input.name))
  for (const [k, v] of Object.entries(input.attributes ?? {})) {
    attribute(node, k, v)
  }
  node.insert(
    0,
    input.children.map((c) => element(c, depth + 1))
  )
  return node
}
function attribute(node: Y.XmlElement, key: string, value: Value) {
  // Yjs declares string attributes by default. The declared XML tree also supports JSON.
  const target: Y.XmlElement<Record<string, Value>> = node
  target.setAttribute(string(key), copy(value))
}
export function roots(doc: Y.Doc, schema: Schema) {
  return Object.entries(schema).map(([name, type]) => {
    switch (type) {
      case "text":
        return doc.getText(name)
      case "richText":
        return doc.getXmlFragment(name)
      case "map":
        return doc.getMap<Value>(name)
      case "array":
        return doc.getArray<Value>(name)
    }
  })
}
// Yjs updates encode items, not the declared root type. Inspect the resolved parents
// after applying the update to the candidate, including items that refer to older ones.
export function validContent(doc: Y.Doc, client: number) {
  for (const item of doc.store.clients.get(client) ?? []) {
    if (!(item instanceof Y.Item) || item.deleted) {
      continue
    }
    const { parent, content, parentSub } = item
    if (parentSub !== null) {
      if (
        !(parent instanceof Y.Map || parent instanceof Y.XmlElement) ||
        !(content instanceof Y.ContentAny) ||
        content.getLength() !== 1
      ) {
        return false
      }
    } else if (parent instanceof Y.XmlFragment) {
      if (
        !(content instanceof Y.ContentType) ||
        !(content.type instanceof Y.XmlElement || content.type instanceof Y.XmlText)
      ) {
        return false
      }
    } else if (parent instanceof Y.Text) {
      if (content instanceof Y.ContentFormat && parent instanceof Y.XmlText) {
        copy(content.value as Value)
        continue
      }
      if (!(content instanceof Y.ContentString)) {
        return false
      }
    } else if (!(parent instanceof Y.Array && content instanceof Y.ContentAny)) {
      return false
    }
    if (content instanceof Y.ContentAny) {
      for (const value of content.getContent()) {
        copy(value as Value)
      }
    }
  }
  return true
}

export function mutate<S extends Schema>(doc: Y.Doc, schema: S, origin: object, callback: (fields: Fields<S>) => void) {
  let active = true
  let failed = false
  function operate<T>(run: () => T) {
    if (!active || failed) {
      throw new Error("This transaction is closed.")
    }
    try {
      return run()
    } catch (error) {
      failed = true
      throw error
    }
  }
  function edit(t: Y.Text): TextEdit {
    return {
      get length() {
        return operate(() => t.length)
      },
      insert(i, s) {
        operate(() => {
          textRange(t, i)
          t.insert(i, string(s))
        })
      },
      delete(i, n) {
        operate(() => {
          textRange(t, i, n)
          t.delete(i, n)
        })
      }
    }
  }
  function tree(node: Y.XmlFragment): XmlChildren {
    return {
      get length() {
        return operate(() => node.length)
      },
      get(i) {
        return operate((): XmlChild | undefined => {
          const child = node.get(i)
          if (child instanceof Y.XmlText) {
            return Object.assign(edit(child), {
              kind: "text" as const,
              format(index: number, n: number, marks: Attributes) {
                operate(() => {
                  textRange(child, index, n)
                  child.format(index, n, copy(marks) as Attributes)
                })
              }
            })
          }
          if (child instanceof Y.XmlElement) {
            return Object.assign(tree(child), {
              kind: "element" as const,
              name: child.nodeName,
              setAttribute(k: string, v: Value) {
                operate(() => attribute(child, k, v))
              },
              removeAttribute(k: string) {
                operate(() => child.removeAttribute(string(k)))
              }
            })
          }
        })
      },
      delete(i, n) {
        operate(() => {
          range(node.length, i, n)
          node.delete(i, n)
        })
      },
      insert(i, items) {
        operate(() => {
          range(node.length, i)
          node.insert(
            i,
            items.map((item) => element(item))
          )
        })
      }
    }
  }
  const fields = Object.fromEntries(
    Object.entries(schema).map(([key, kind]) => {
      if (kind === "text") {
        return [key, edit(doc.getText(key))]
      }
      if (kind === "richText") {
        return [key, tree(doc.getXmlFragment(key))]
      }
      if (kind === "array") {
        const array = doc.getArray<Value>(key)
        return [
          key,
          {
            get length() {
              return operate(() => array.length)
            },
            get(i) {
              return operate(() => structuredClone(array.get(i)))
            },
            insert(i, values) {
              operate(() => {
                range(array.length, i)
                array.insert(
                  i,
                  values.map((x) => copy(x))
                )
              })
            },
            delete(i, n) {
              operate(() => {
                range(array.length, i, n)
                array.delete(i, n)
              })
            }
          } satisfies Roots["array"]
        ]
      }
      const map = doc.getMap<Value>(key)
      return [
        key,
        {
          get(k) {
            return operate(() => structuredClone(map.get(string(k))))
          },
          set(k, v) {
            operate(() => map.set(string(k), copy(v)))
          },
          delete(k) {
            operate(() => map.delete(string(k)))
          }
        } satisfies Roots["map"]
      ]
    })
  ) as Fields<S>
  try {
    doc.transact(() => {
      const result: unknown = callback(fields)
      if (failed || result !== undefined) {
        throw new Error("A document transaction must finish synchronously.")
      }
    }, origin)
  } finally {
    active = false
  }
}
export function initial<S extends Schema>(ref: RecordKey, schema: S, rules?: DocumentRules<S>) {
  if (rules?.seed) {
    if (rules.initialize) {
      throw new Error("Choose a seed or an initializer.")
    }
    return rules.seed(ref).slice()
  }
  const doc = new Y.Doc()
  try {
    if (rules?.initialize) {
      mutate(doc, schema, {}, (fields) => rules.initialize!(ref, fields))
    }
    return Y.encodeStateAsUpdate(doc)
  } finally {
    doc.destroy()
  }
}
