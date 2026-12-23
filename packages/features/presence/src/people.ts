// How a person looks to everyone in a room, from what each of their tabs shares, and what's saved with each connection.
import type { JsonValue } from "better-apps/client"
import type { CursorPlace, JsonObject, PersonChange, PersonState, Place, Profile, Sends, Status } from "./protocol.js"

/** One connection: who it is, which the app's server said, and what its tab shares. */
export interface Tab extends Profile {
  /** Tells people apart in the room. Pages never see it. */
  key: string
  /** Whether they count toward the guests' half of the room. */
  limited: boolean
  /** The browser tab's own name. */
  tab: string
  /** When the connection's time is up. */
  until: number
  openedAt: number
  /** Orders a person's tabs by when each was last used. */
  used: number
  status: Status
  metadata: JsonObject | null
  cursor: CursorPlace | null
  selection: Place | null
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** A tab as bytes of UTF-8 JSON, so text in any script takes the room it's counted as. */
export function encodeTab(tab: Tab): Uint8Array {
  const saved: Tab = {
    id: tab.id,
    type: tab.type,
    name: tab.name,
    image: tab.image,
    userId: tab.userId,
    key: tab.key,
    limited: tab.limited,
    tab: tab.tab,
    until: tab.until,
    openedAt: tab.openedAt,
    used: tab.used,
    status: tab.status,
    metadata: tab.metadata,
    cursor: tab.cursor,
    selection: tab.selection
  }
  return encoder.encode(JSON.stringify(saved))
}

/** Reads a saved tab, or `null` when it can't, since another version of this code may have saved it. */
export function decodeTab(state: Uint8Array | null): Tab | null {
  try {
    const saved = JSON.parse(decoder.decode(state ?? new Uint8Array())) as Partial<Tab>
    const isReadable =
      [saved.id, saved.key, saved.tab, saved.type, saved.status].every((value) => typeof value === "string") &&
      [saved.until, saved.openedAt, saved.used].every((value) => typeof value === "number")
    return isReadable ? (saved as Tab) : null
  } catch {
    return null
  }
}

/** Groups tabs by person, the one each used last first. */
export function byPerson<Each extends Tab>(tabs: Iterable<Each>): Map<string, Each[]> {
  const people = new Map<string, Each[]>()
  for (const tab of tabs) {
    people.set(tab.id, [...(people.get(tab.id) ?? []), tab])
  }
  for (const theirs of people.values()) {
    theirs.sort((a, b) => b.used - a.used || b.openedAt - a.openedAt)
  }
  return people
}

/** A person as everyone gets them, from their tabs with the current one first. */
export function showPerson(tabs: readonly Tab[], sends: Sends): PersonState {
  const current = tabs[0] as Tab
  const status: Status = tabs.some((tab) => tab.status === "present") ? "present" : "away"
  return {
    id: current.id,
    type: current.type,
    name: sends.names ? current.name : null,
    image: sends.images ? current.image : null,
    userId: sends.userIds ? current.userId : null,
    status: sends.status ? status : null,
    metadata: sends.metadata === false ? null : current.metadata,
    cursor: sends.cursors && status === "present" ? current.cursor : null,
    selection: sends.textSelections ? current.selection : null
  }
}

function pick(value: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(keys.flatMap((key) => (Object.hasOwn(value, key) ? [[key, value[key] as JsonValue]] : [])))
}

/** What of a tab's own values the room sends. */
export function sentMetadata(metadata: JsonObject | null, sends: Sends): JsonObject | null {
  if (sends.metadata === false || metadata === null) {
    return null
  }
  return sends.metadata === true ? metadata : pick(metadata, sends.metadata)
}

const isSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** The fields that differ between two states of one person, or `null` when none do. */
export function changesTo(before: PersonState, after: PersonState): PersonChange | null {
  const changed = Object.entries(after).filter(([key, value]) => !isSame(before[key as keyof PersonState], value))
  return changed.length === 0 ? null : { ...(Object.fromEntries(changed) as Partial<PersonState>), id: after.id }
}
