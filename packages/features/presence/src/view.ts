// What a page knows about a room, in the stores its interface reads: who's there, and where their cursors, selections
// and typing are. Objects and lists stay the same while nothing in them changed, so little is drawn again.
import { createStore, type BetterAppsClientError } from "better-apps/client"
import type { Person, RecordTypes } from "./options.js"
import type {
  CursorPlace,
  JsonObject,
  PersonChange,
  PersonState,
  Place,
  Profile,
  RoomMessage,
  Sends
} from "./protocol.js"

/**
 * Where a page's connection to a room stands. `reconnecting` is a network or server failure it's getting over, and
 * `refused` means the room doesn't let it in, for the reason `error` has.
 */
export type ConnectionState = "connecting" | "open" | "reconnecting" | "refused"

/** Who's in a record's room. */
export interface PresenceState<Types extends RecordTypes = RecordTypes> {
  /** The viewer, with this tab's own values, or `null` until the room answers and while it refuses. */
  me: Person<Types["metadata"]> | null
  /** Everyone else, in the order they came. */
  others: readonly Person<Types["sharedMetadata"]>[]
  /** What the room sends now, or `null` until it answers. */
  sends: Sends | null
  connection: ConnectionState
  /** How this tab currently exchanges cursors. Other updates always go through the room. */
  cursorTransport: "managed" | "webrtc"
  /** Why the room refused, or `INVALID_INPUT` for values it didn't take, until something works again. */
  error: BetterAppsClientError | null
}

/** A spot someone shares, by their id in the room. */
export interface SharedPlace {
  personId: string
  place: Place
}

/** Someone's cursor, by their id in the room. */
export interface SharedCursor extends SharedPlace {
  place: CursorPlace
}

/** Where someone types, by their id in the room. `where` is `""` for the record as a whole. */
export interface SharedTyping {
  personId: string
  where: string
}

/** Reads the place to share when it's sent, so a place that changes often costs no more than it's sent. */
export type ReadPlace = () => Place | null

const nobody: PresenceState = {
  me: null,
  others: [],
  sends: null,
  connection: "connecting",
  cursorTransport: "managed",
  error: null
}
const noPlaces: readonly never[] = []
const noTyping: readonly SharedTyping[] = []
/** Milliseconds after someone's last key before they count as done typing. */
const typingMs = 4000
/** Milliseconds a dropped connection keeps showing who was there. */
const lingerMs = 30_000

const hasSameFields = (a: object, b: object) =>
  Object.entries(b).every(([key, value]) => (a as Record<string, unknown>)[key] === value)

/** The list from before when nothing in it changed, so what reads it doesn't run again. */
function keepList<Item extends object>(before: readonly Item[], after: readonly Item[]): readonly Item[] {
  const isSame =
    before.length === after.length && after.every((item, index) => hasSameFields(before[index] as Item, item))
  return isSame ? before : after
}

function personOf(state: Omit<PersonState, "cursor" | "selection">, before: Person | null | undefined): Person {
  const { id, type, name, image, status, userId } = state
  const isKept = before && JSON.stringify(before.metadata) === JSON.stringify(state.metadata)
  const person: Person = { id, type, name, image, status, metadata: isKept ? before.metadata : state.metadata, userId }
  return before && hasSameFields(before, person) ? before : person
}

/** Keeps the stores for one record's room. `ownValues` reads this tab's own values. */
export function createView(ownValues: () => JsonObject | null) {
  const store = createStore<PresenceState>(nobody)
  const cursors = createStore<readonly SharedCursor[]>(noPlaces)
  const selections = createStore<readonly SharedPlace[]>(noPlaces)
  const typing = createStore(noTyping)
  const people = new Map<string, PersonState>()
  const typists = new Map<string, { where: string; timer: ReturnType<typeof setTimeout> }>()
  let direct: { id: string; place: CursorPlace | null } | null = null
  let me: Profile | null = null
  let sends: Sends | null = null
  let linger: ReturnType<typeof setTimeout> | undefined

  const isOther = (id: string) => id !== me?.id

  /** Puts what changed in the stores. */
  const publish = (changes: Partial<Pick<PresenceState, "connection" | "error">> = {}) => {
    store.setState((before) => {
      const known = new Map((before.others as Person[]).map((person) => [person.id, person]))
      const others = [...people.values()]
        .filter(({ id }) => isOther(id))
        .map((each) => personOf(each, known.get(each.id)))
      const own = me && { ...me, status: people.get(me.id)?.status ?? null, metadata: ownValues() }
      const next: PresenceState = {
        ...before,
        ...changes,
        me: own && personOf(own, before.me as Person | null),
        others: keepList(before.others as Person[], others),
        sends
      }
      return hasSameFields(before, next) ? before : next
    })
    const isOpen = store.getSnapshot().connection === "open"
    const placesOf = <Shared extends Place>(read: (person: PersonState) => Shared | null) =>
      [...people.values()].flatMap((person) => {
        const place = isOpen && isOther(person.id) ? read(person) : null
        return place ? [{ personId: person.id, place }] : []
      })
    cursors.setState((before) =>
      keepList(
        before,
        placesOf(({ id, cursor }) => (direct?.id === id ? direct.place : cursor))
      )
    )
    selections.setState((before) =>
      keepList(
        before,
        placesOf(({ selection }) => selection)
      )
    )
    const typingNow = [...typists].map(([personId, { where }]) => ({ personId, where }))
    typing.setState((before) => keepList(before, typingNow))
  }

  const stopTyping = (id: string) => {
    clearTimeout(typists.get(id)?.timer)
    typists.delete(id)
  }
  const nobodyTypes = () => {
    for (const id of Array.from(typists.keys())) {
      stopTyping(id)
    }
  }
  /** Shows someone typing until a while after their last key, since nobody may say that they stopped. */
  const readTyping = (id: string, where: string | null) => {
    stopTyping(id)
    if (where !== null && isOther(id)) {
      const timer = setTimeout(() => {
        typists.delete(id)
        publish()
      }, typingMs)
      typists.set(id, { where, timer })
    }
  }
  const readChange = ({ typing: where, ...change }: PersonChange) => {
    // Someone new comes with every field.
    people.set(change.id, { ...people.get(change.id), ...change } as PersonState)
    if (where !== undefined) {
      readTyping(change.id, where)
    }
  }
  const empty = () => {
    me = null
    sends = null
    people.clear()
    nobodyTypes()
    clearTimeout(linger)
  }

  return {
    store,
    cursors,
    selections,
    typing,
    publish,
    transport(isDirect: boolean) {
      if (!isDirect) {
        direct = null
      }
      store.setState((before) => ({ ...before, cursorTransport: isDirect ? "webrtc" : "managed" }))
      publish()
    },
    receiveCursor(id: string, place: CursorPlace | null) {
      if (!sends?.cursors || !people.has(id) || !isOther(id)) {
        return
      }
      direct = { id, place }
      cursors.setState(place ? [{ personId: id, place }] : [])
    },
    sends: () => sends,
    error: () => store.getSnapshot().error,
    /** Takes in what the room said about people. `publish` shows it. */
    read(message: RoomMessage) {
      if (message.welcome) {
        empty()
        me = message.welcome.me
      }
      if (message.sends) {
        // Checking access again says the same as before, which nothing should draw again for.
        const shown = store.getSnapshot().sends
        sends = JSON.stringify(shown) === JSON.stringify(message.sends) ? shown : message.sends
        if (!message.sends.typing) {
          nobodyTypes()
        }
      }
      for (const person of message.people ?? []) {
        people.set(person.id, person)
      }
      for (const change of message.changes ?? []) {
        readChange(change)
      }
      for (const id of message.left ?? []) {
        people.delete(id)
        stopTyping(id)
      }
    },
    /** Hides what moves at once, and everyone else after a while, so a brief drop doesn't empty the page. */
    dropped() {
      nobodyTypes()
      if (store.getSnapshot().connection !== "reconnecting") {
        clearTimeout(linger)
        linger = setTimeout(() => {
          people.clear()
          publish()
        }, lingerMs)
      }
      publish({ connection: "reconnecting" })
    },
    refused(error: BetterAppsClientError) {
      empty()
      publish({ connection: "refused", error })
    },
    clear() {
      empty()
      store.setState(nobody)
      publish()
    }
  }
}
