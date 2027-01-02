export type Schema = Readonly<Record<string, "text" | "richText" | "map" | "array">>
export type Ref = { subjectType: string; subjectId: string }
export type RecordKey = Ref & { organizationId: string | null }
export type Ticket = { ticket: string; url: string }
const signalNames = ["cursors", "typing", "selections", "metadata"] as const
export type SignalOptions = Partial<Record<(typeof signalNames)[number], boolean | { maxConnections: number }>>
export type RoomRules = { presence?: true | SignalOptions; sharedFields?: Schema }
export type Rooms = Readonly<Record<string, RoomRules>>
export type FieldsOf<T> = T extends { sharedFields: infer Fields extends Schema } ? Fields : never
export const text = () => "text" as const
export const richText = () => "richText" as const
export const map = () => "map" as const
export const array = () => "array" as const
const kinds = ["text", "richText", "map", "array"]
export function schemaBytes(fields: Schema) {
  const keys = Object.keys(fields).sort()
  if (!keys.length || keys.length > 64) {
    throw new Error("Declare between 1 and 64 shared fields.")
  }
  return Uint8Array.from(
    keys.flatMap((key) => {
      const kind = kinds.indexOf(fields[key]!)
      if (kind < 0 || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)) {
        throw new Error("Invalid shared field.")
      }
      return [key.length, ...new TextEncoder().encode(key), kind + 1]
    })
  )
}
export function signals(rule: RoomRules) {
  const p = rule.presence
  if (!p) {
    return 0
  }
  if (p === true) {
    return 1
  }
  return 1 + (p.cursors ? 2 : 0) + (p.typing ? 4 : 0) + (p.selections ? 8 : 0) + (p.metadata ? 16 : 0)
}
export function limits(rule: RoomRules) {
  const p = rule.presence
  return signalNames.map((name) => {
    const setting = p && p !== true && p[name]
    if (!setting || setting === true) {
      return 0
    }
    const max = setting.maxConnections
    if (!Number.isInteger(max) || max < 1 || max > 0xffffffff) {
      throw new Error("Use a positive 32-bit connection limit for " + name + ".")
    }
    return max
  })
}
export function checkRooms(rooms: Rooms) {
  if (!Object.keys(rooms).length) {
    throw new Error("Declare at least one collaboration subject.")
  }
  for (const rule of Object.values(rooms)) {
    limits(rule)
    if (rule.sharedFields) {
      schemaBytes(rule.sharedFields)
    } else if (!rule.presence) {
      throw new Error("Enable presence or shared fields.")
    }
  }
}
