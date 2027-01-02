import type { JsonValue } from "better-apps/client"

export type Activity = {
  away?: boolean
  typing?: boolean
  selection?: JsonValue
  metadata?: JsonValue
}

type Delivery = { active: number; watching: boolean }
export type Member = { id: number; name: string; person: string; color: string | null; state: Activity }
export type Welcome = Delivery & {
  type: "welcome"
  generation: string
  canEdit: boolean
  id: number
  ttl: number
  observer?: boolean
  color: string | null
  presence: number
  schema: number[]
}
type Control =
  | Welcome
  | ({ type: "signals" } & Delivery)
  | { type: "join"; member: Member }
  | { type: "roster"; members: (Member & { position?: number[] })[] }
  | { type: "leave"; id: number }
  | { type: "state"; id: number; state: Activity }

function invalid(): never {
  throw new Error("Invalid collaboration message.")
}

function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid()
  }
}

function json(value: unknown): JsonValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(json)
  }
  object(value)
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    invalid()
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, json(item)]))
}

export function readActivity(value: unknown) {
  object(value)
  const result: Activity = {}
  for (const key of ["away", "typing"] as const) {
    const flag = value[key]
    if (flag !== undefined) {
      if (typeof flag !== "boolean") {
        invalid()
      }
      result[key] = flag
    }
  }
  for (const key of ["selection", "metadata"] as const) {
    if (value[key] !== undefined) {
      result[key] = json(value[key])
    }
  }
  return result
}

function integer(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    invalid()
  }
  return value
}

function bytes(value: unknown) {
  if (!Array.isArray(value)) {
    invalid()
  }
  return value.map((n: unknown) => {
    const byte = integer(n)
    return byte <= 255 ? byte : invalid()
  })
}

function color(value: unknown) {
  if (value !== null && typeof value !== "string") {
    invalid()
  }
  return value
}

function member(value: unknown) {
  object(value)
  const { id, name, person, state } = value
  if (typeof name !== "string" || typeof person !== "string") {
    invalid()
  }
  return { id: integer(id), name, person, color: color(value.color), state: readActivity(state) }
}

function delivery(value: Record<string, unknown>) {
  const { active, watching } = value
  if (typeof watching !== "boolean") {
    invalid()
  }
  return { active: integer(active), watching }
}

/** Keep the browser decoder independent of the server's API validation library. */
export function readControl(value: unknown): Control {
  object(value)
  switch (value.type) {
    case "welcome": {
      const { generation, canEdit, observer } = value
      if (
        typeof generation !== "string" ||
        !/^[0-9a-f]{32}$/.test(generation) ||
        typeof canEdit !== "boolean" ||
        (observer !== undefined && typeof observer !== "boolean")
      ) {
        invalid()
      }
      return {
        type: "welcome",
        generation,
        canEdit,
        id: integer(value.id),
        ttl: integer(value.ttl),
        observer,
        color: color(value.color),
        ...delivery(value),
        presence: integer(value.presence),
        schema: bytes(value.schema)
      }
    }
    case "signals":
      return { type: "signals", ...delivery(value) }
    case "join":
      return { type: "join", member: member(value.member) }
    case "roster": {
      if (!Array.isArray(value.members)) {
        invalid()
      }
      const members = value.members.map((entry: unknown) => {
        object(entry)
        return { ...member(entry), position: entry.position === undefined ? undefined : bytes(entry.position) }
      })
      return { type: "roster", members }
    }
    case "leave":
      return { type: "leave", id: integer(value.id) }
    case "state":
      return { type: "state", id: integer(value.id), state: readActivity(value.state) }
    default:
      return invalid()
  }
}
