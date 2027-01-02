// A record's room, for adapters: who's in it, what they share, and what everyone is sent. It runs wherever something can
// hold WebSockets open, and an adapter gives it those and a little storage. A room can lose its memory while it sleeps,
// so it rebuilds itself from its storage and from what it saved with each connection.
import type { Arrival, Refusal, RoomRef } from "./adapter.js"
import { createAdmission, randomHex, type RoomStore } from "./admission.js"
import { batchMs, limits, pageShare } from "./limits.js"
import { checkMetadata, readPageMessage } from "./messages.js"
import type { Person } from "./options.js"
import { createPairing } from "./pairing.js"
import { byPerson, changesTo, decodeTab, encodeTab, sentMetadata, showPerson, type Tab } from "./people.js"
import {
  closeCodes,
  type ClosingReason,
  type JsonObject,
  type PersonChange,
  type PersonState,
  type RoomMessage,
  type Sends
} from "./protocol.js"
import { sendsNothing, sendsTheSame, type ResolvedRules } from "./rules.js"

export { roomName, type Arrival, type JoinAnswer, type Refusal, type RoomRef } from "./adapter.js"
export type { RoomStore } from "./admission.js"
export type { Rate } from "./limits.js"
export type { Person, RoomFacts, RoomRules, RoomSubjects, SendsSettings } from "./options.js"
export { resolveSubjects, type ResolvedRules } from "./rules.js"
export {
  ping,
  subprotocol,
  ticketPrefix,
  type AwayAfter,
  type JsonObject,
  type PersonType,
  type Sends,
  type Status
} from "./protocol.js"

/** What a room runs on. `Socket` is the adapter's own handle for an open WebSocket. */
export interface RoomHost<Socket extends object> {
  /** The WebSockets still open, when the room starts again after it slept. */
  sockets(): Iterable<Socket>
  send(socket: Socket, message: string): void
  close(socket: Socket, code: number, reason: string): void
  /** Keeps up to 16 KB with a socket while the room sleeps. */
  save(socket: Socket, state: Uint8Array): void
  load(socket: Socket): Uint8Array | null
  /** When the socket's last ping was answered, in milliseconds since 1970, or `null` before the first. */
  lastPing(socket: Socket): number | null
  store: RoomStore
  /** Empties the store and cancels the alarm. */
  clear(): void
  /** Calls the room's `wake` at a time, in place of any earlier alarm. */
  setAlarm(at: number): void
  /** Told about failures in the app's `sends` or `metadata` schema. */
  onError(error: unknown): void
}

/** A record's room. */
export interface Room<Socket extends object> {
  /** Makes a ticket for someone the app let in, or says why not. */
  join(ref: RoomRef, arrival: Arrival): { ticket: string } | { refused: Refusal }
  /** Uses a ticket. When it works, `accept` opens the socket and its person is in the room. */
  open(ticket: string, accept: () => Socket): boolean
  message(socket: Socket, data: unknown): void
  /** A socket closed, or failed. */
  closed(socket: Socket): void
  /** Drops connections that died or whose time is up. The host calls it at the time it set. */
  wake(): void
  list(): Person[]
  /** Closes every connection, or one user's. */
  disconnect(userId: string | null): void
}

interface Connection<Socket> extends Tab {
  socket: Socket
  typing: string | null
  /** Whether it has had its first message, with everyone in the room. */
  isWelcome: boolean
  /** Whether it was last told that it's its person's current tab. */
  isCurrent: boolean
  isSaved: boolean
  budget: { messages: number; at: number }
  /** Messages dropped since it last kept to its share, and when the last was. */
  dropped: number
  droppedAt: number
}

const slotOf = ({ key, tab }: Pick<Arrival, "key" | "tab">) => JSON.stringify([key, tab])
/** Milliseconds without going over its share before a page is asked to send everything again. */
const quietMs = 2000
/**
 * Starts a record's room on a host, picking up where it left off when it slept. `subjects` is what `resolveSubjects`
 * makes of the app's settings.
 */
export function createRoom<Socket extends object>(
  host: RoomHost<Socket>,
  subjects: ReadonlyMap<string, ResolvedRules>
): Room<Socket> {
  const admission = createAdmission(host.store)
  const connections = new Map<Socket, Connection<Socket>>()
  const stored = new Map(host.store.entries())
  let ref = (stored.get("ref") as RoomRef | undefined) ?? null
  let sends = (stored.get("sends") as Sends | undefined) ?? null
  /** When the app's `sends` was last asked, and for how many connections. */
  let asked: { at: number; connections: number } | null = null
  /** Each person as pages last heard of them. */
  const shown = new Map<string, PersonState>()
  /** People something may have changed about, by id. */
  const changed = new Set<string>()
  /** People who pressed a key or stopped typing. */
  const typed = new Set<string>()
  let lastUse = 0
  let alarm: number | null = null
  let batch: { timer: ReturnType<typeof setTimeout>; at: number } | null = null
  /** When pages were last sent what changed. */
  let flushedAt = 0

  const rulesOf = ({ subjectType }: RoomRef): ResolvedRules => {
    const rules = subjects.get(subjectType)
    if (!rules) {
      throw new Error(`The room isn't set up for the "${subjectType}" subject type.`)
    }
    return rules
  }

  const send = (socket: Socket, message: RoomMessage | string) => {
    try {
      host.send(socket, typeof message === "string" ? message : JSON.stringify(message))
    } catch {
      // It's closing. The host says so with `closed`, or the next check drops it.
    }
  }

  const pairing = createPairing(host.store, send, stored.get("pair"))

  /** How many messages a second each page may send when this many are connected. */
  const shareOf = (count: number) =>
    pageShare((ref && subjects.get(ref.subjectType)?.maxRate) ?? limits.defaultRate, count)
  /** What pages were last told. */
  let share = (stored.get("share") as number | undefined) ?? shareOf(0)

  /** The connections whose time isn't up. */
  const live = (now: number) => [...connections.values()].filter(({ until }) => until > now)

  /** Keeps only what the room sends, so nothing old shows when something comes back on. */
  const keep = (connection: Connection<Socket>, on: Sends) => {
    connection.metadata = sentMetadata(connection.metadata, on)
    connection.cursor = on.cursors ? connection.cursor : null
    connection.selection = on.textSelections ? connection.selection : null
    connection.typing = on.typing ? connection.typing : null
  }

  const touch = (connection: Connection<Socket>) => {
    connection.isSaved = false
    changed.add(connection.id)
  }

  const flushIn = (ms: number) => {
    const at = Date.now() + ms
    if (batch && batch.at <= at) {
      return
    }
    clearTimeout(batch?.timer)
    batch = { at, timer: setTimeout(flush, ms) }
  }

  /** What the app says the room sends now. Without an answer it can use, the room sends only who's here. */
  const askSends = (room: RoomRef, people: number, count: number): Sends => {
    const rules = rulesOf(room)
    try {
      return rules.sends({ ...room, connections: count, people, current: sends ?? rules.defaults })
    } catch (error) {
      host.onError(error)
      return sendsNothing
    }
  }

  /** Asks the app what to send when people came or went. Returns whether that changed. */
  const decide = (room: RoomRef, people: number, count: number, now: number): boolean => {
    if (asked && (asked.connections === count || now - asked.at < limits.sendsEveryMs)) {
      if (asked.connections !== count) {
        flushIn(asked.at + limits.sendsEveryMs - now)
      }
      return false
    }
    asked = { at: now, connections: count }
    const next = askSends(room, people, count)
    if (sends && sendsTheSame(sends, next)) {
      return false
    }
    sends = next
    host.store.put("sends", next)
    for (const connection of connections.values()) {
      keep(connection, next)
      connection.isSaved = false
      changed.add(connection.id)
    }
    return true
  }

  const welcome = (
    connection: Connection<Socket>,
    on: Sends,
    rules: ResolvedRules,
    now: number,
    /** Whether what the room sends changed since this page connected, so it may have ignored what the page shared. */
    isDecided: boolean
  ) => {
    const { id, type, name, image, userId, until, isCurrent, socket } = connection
    send(socket, {
      welcome: { me: { id, type, name, image, userId }, expiresIn: until - now, awayAfter: rules.awayAfter },
      sends: on,
      rate: share,
      people: [...shown.values()],
      current: isCurrent,
      ...(isDecided ? { resend: true } : {})
    })
  }

  /** Sends everyone what changed since the last time, and saves it. */
  const flush = () => {
    clearTimeout(batch?.timer)
    batch = null
    if (!ref || connections.size === 0) {
      changed.clear()
      typed.clear()
      shown.clear()
      return
    }
    const now = Date.now()
    flushedAt = now
    const people = byPerson(live(now))
    const count = live(now).length
    const isDecided = decide(ref, people.size, count, now)
    const on = sends ?? sendsNothing
    const message: RoomMessage = isDecided ? { sends: on } : {}
    if (shareOf(count) !== share) {
      share = shareOf(count)
      host.store.put("share", share)
      message.rate = share
    }
    const changes = new Map<string, PersonChange>()
    const left: string[] = []
    for (const id of changed) {
      const tabs = people.get(id)
      const before = shown.get(id)
      if (!tabs) {
        if (shown.delete(id)) {
          left.push(id)
        }
        continue
      }
      const after = showPerson(tabs, on)
      const change = before ? changesTo(before, after) : after
      if (change) {
        shown.set(id, after)
        changes.set(id, change)
      }
    }
    for (const id of typed) {
      const [current] = people.get(id) ?? []
      if (current && on.typing) {
        changes.set(id, { ...(changes.get(id) ?? { id }), typing: current.typing })
      }
    }
    if (changes.size > 0) {
      message.changes = [...changes.values()]
    }
    if (left.length > 0) {
      message.left = left
    }
    // A page never draws its own cursor. Keep mixed changes, acknowledgements and room settings intact.
    const only =
      message.changes?.length === 1 && !message.left && !message.sends && !message.rate ? message.changes[0] : undefined
    const cursorOwner = only?.cursor !== undefined && Object.keys(only).length === 2 ? only.id : null
    const text = Object.keys(message).length > 0 ? JSON.stringify(message) : null
    const rules = rulesOf(ref)
    for (const connection of connections.values()) {
      const isCurrent = people.get(connection.id)?.[0] === connection
      const wasCurrent = connection.isCurrent
      connection.isCurrent = isCurrent
      if (!connection.isWelcome) {
        connection.isWelcome = true
        welcome(connection, on, rules, now, isDecided)
      } else {
        if (text && cursorOwner !== connection.id) {
          send(connection.socket, text)
        }
        if (isCurrent !== wasCurrent) {
          send(connection.socket, { current: isCurrent })
        }
      }
      if (!connection.isSaved) {
        connection.isSaved = true
        host.save(connection.socket, encodeTab(connection))
      }
    }
    if (rules.directCursors || stored.has("pair")) {
      pairing.sync(live(now), on.cursors ? rules.directCursors : null)
    }
    changed.clear()
    typed.clear()
  }

  /** Sets the next alarm, or clears up once there's nothing to wake for. */
  const schedule = () => {
    const now = Date.now()
    const ends = [...connections.values()].map(({ until }) => until)
    const forgotten = admission.expire(now)
    const times = [...ends, ...(connections.size > 0 ? [now + limits.checkEveryMs] : []), forgotten ?? Infinity]
    const next = Math.min(...times)
    if (next === Infinity) {
      alarm = null
      ref = null
      sends = null
      asked = null
      share = shareOf(0)
      host.clear()
    } else if (alarm === null || alarm <= now || next < alarm) {
      alarm = Math.max(next, now + 1)
      host.setAlarm(alarm)
    }
  }

  const forget = (connection: Connection<Socket>) => {
    pairing.left(connection.id)
    connections.delete(connection.socket)
    changed.add(connection.id)
    flushIn(limits.batchMs)
  }

  /** Closes a connection, saying why first: some browsers never hear about a close from the other side. */
  const end = (connection: Connection<Socket>, reason: ClosingReason | null) => {
    if (reason) {
      send(connection.socket, { closing: reason })
    }
    forget(connection)
    try {
      // Nothing is left to say about it when the host reports it closed, which may be after the room slept.
      host.save(connection.socket, new Uint8Array())
      host.close(connection.socket, reason ? closeCodes[reason] : 1001, reason ?? "")
    } catch {
      // It's closed already.
    }
  }

  /** Whether a message is within what a connection may send. One that keeps going over is closed. */
  const mayGoOn = (connection: Connection<Socket>, now: number): boolean => {
    const perSecond = share * limits.overShare
    // In a full room with a low `maxRate`, a page's share can be less than one a second. It still has to fit a message.
    const most = Math.max(perSecond, limits.overShare)
    const { budget } = connection
    budget.messages = Math.min(most, budget.messages + ((now - budget.at) / 1000) * perSecond)
    budget.at = now
    if (budget.messages >= 1) {
      budget.messages -= 1
      return true
    }
    connection.dropped += 1
    connection.droppedAt = now
    if (connection.dropped > most * 10) {
      end(connection, "RATE_LIMITED")
    } else if (connection.dropped === 1) {
      catchUp(connection)
    }
    return false
  }

  /**
   * Asks a page to send everything again once it keeps to its share. A slow network can hold a page's messages back and
   * deliver them all at once, and the ones dropped then may be its latest.
   */
  const catchUp = (connection: Connection<Socket>) => {
    setTimeout(() => {
      if (!connections.has(connection.socket)) {
        return
      }
      if (Date.now() - connection.droppedAt < quietMs) {
        catchUp(connection)
        return
      }
      connection.dropped = 0
      send(connection.socket, { resend: true })
    }, 1000)
  }

  const takeMetadata = (
    connection: Connection<Socket>,
    rules: ResolvedRules,
    sent: { seq: number; value: JsonObject }
  ) => {
    if (!sends || sends.metadata === false || !rules.metadata) {
      return
    }
    try {
      const checked = checkMetadata(rules.metadata, sent.value)
      if ("value" in checked) {
        connection.metadata = checked.value
        keep(connection, sends)
        send(connection.socket, { accepted: sent.seq })
      } else {
        send(connection.socket, { rejected: { seq: sent.seq, ...checked } })
      }
    } catch (error) {
      host.onError(error)
      send(connection.socket, { rejected: { seq: sent.seq, message: "The room couldn't check those values." } })
    }
  }

  const add = (socket: Socket, saved: Tab, isWelcome: boolean): Connection<Socket> => {
    const connection: Connection<Socket> = {
      ...saved,
      socket,
      typing: null,
      isWelcome,
      isCurrent: false,
      isSaved: isWelcome,
      budget: { messages: shareOf(0) * limits.overShare, at: saved.openedAt },
      dropped: 0,
      droppedAt: 0
    }
    connections.set(socket, connection)
    lastUse = Math.max(lastUse, saved.used)
    return connection
  }

  const savedWith = (socket: Socket) => (ref && subjects.has(ref.subjectType) ? decodeTab(host.load(socket)) : null)

  /** Takes a person's tabs as pages last heard of them. */
  const remember = (tabs: Connection<Socket>[]) => {
    for (const [index, tab] of tabs.entries()) {
      tab.isCurrent = index === 0
      shown.set(tab.id, showPerson(tabs, sends ?? sendsNothing))
    }
  }

  /** A connection that closed before the room woke, so `restore` never saw it. Pages still show its person. */
  const missed = (socket: Socket): Connection<Socket> | null => {
    const saved = savedWith(socket)
    const connection = saved && add(socket, saved, true)
    if (connection) {
      remember(byPerson(connections.values()).get(connection.id) ?? [])
    }
    return connection
  }

  /** Picks up the connections that were open when the room fell asleep. */
  const restore = () => {
    for (const socket of host.sockets()) {
      const saved = savedWith(socket)
      if (saved) {
        add(socket, saved, true)
      } else {
        // Its page joins again and shares its state again.
        send(socket, { closing: "ENDED" })
        host.close(socket, closeCodes.ENDED, "ENDED")
      }
    }
    // Pages last heard about everyone here, including anyone whose time ran out since.
    for (const tabs of byPerson(connections.values()).values()) {
      remember(tabs)
    }
    const now = Date.now()
    for (const { id, until } of connections.values()) {
      if (until <= now) {
        changed.add(id)
      }
    }
    if (connections.size > 0) {
      flushIn(limits.batchMs)
    }
  }
  restore()

  /** Takes back the tickets a tab hasn't used. */
  const cancelTickets = (slot: string) => {
    for (const ticket of admission.tickets()) {
      if (slotOf(ticket.arrival) === slot) {
        admission.cancel(ticket)
      }
    }
  }

  /** Makes sure a person has a place for one more tab, or says why there's none. */
  const makePlace = (arrival: Arrival, rules: ResolvedRules, now: number): Refusal | null => {
    const slot = slotOf(arrival)
    cancelTickets(slot)
    const taken = new Map<string, Pick<Arrival, "key" | "limited">>()
    for (const place of [...live(now), ...admission.tickets().map((ticket) => ticket.arrival)]) {
      taken.set(slotOf(place), place)
    }
    if (taken.has(slot)) {
      return null
    }
    if ([...taken.values()].filter(({ key }) => key === arrival.key).length >= limits.connectionsPerPerson) {
      const [oldest] = live(now)
        .filter(({ key }) => key === arrival.key)
        .sort((a, b) => a.used - b.used || a.openedAt - b.openedAt)
      const ticket = admission.tickets().find((each) => each.arrival.key === arrival.key)
      if (oldest) {
        end(oldest, "REPLACED")
        cancelTickets(slotOf(oldest))
      } else if (ticket) {
        admission.cancel(ticket)
      }
      return null
    }
    const guests = [...taken.values()].filter(({ limited }) => limited).length
    const isFull =
      taken.size >= rules.maxConnections || (arrival.limited && guests >= Math.floor(rules.maxConnections / 2))
    return isFull ? "LIMIT_EXCEEDED" : null
  }

  const refusalOf = (arrival: Arrival, rules: ResolvedRules, now: number): Refusal | null => {
    if (admission.isOutdated(arrival, now)) {
      return "OUTDATED"
    }
    return admission.asksTooOften(arrival.key, now) ? "RATE_LIMITED" : makePlace(arrival, rules, now)
  }

  /** Drops connections that died, and those and tickets whose time is up, so none of them take a place. */
  const sweep = (now: number) => {
    admission.expire(now)
    for (const connection of Array.from(connections.values())) {
      const heardAt = Math.max(host.lastPing(connection.socket) ?? 0, connection.budget.at)
      if (connection.until <= now) {
        end(connection, "ENDED")
      } else if (heardAt < now - limits.silentMs) {
        end(connection, null)
      }
    }
  }

  return {
    join(room, arrival) {
      const now = Date.now()
      const rules = rulesOf(room)
      // Each join can put the next alarm off when the room slept in between, so it does the alarm's work too.
      sweep(now)
      const refused = refusalOf(arrival, rules, now)
      if (!ref) {
        ref = { subjectType: room.subjectType, subjectId: room.subjectId, orgId: room.orgId }
        host.store.put("ref", ref)
      }
      const answer = refused ? { refused } : { ticket: admission.issue(arrival, now).id }
      schedule()
      return answer
    },
    open(ticket, accept) {
      const now = Date.now()
      const arrival = admission.use(ticket, now)
      // A clock ahead of this one can't make a connection last longer than its time.
      const until = arrival ? Math.min(arrival.checkedAt, now) + arrival.ttl : 0
      if (!ref || !arrival || until <= now) {
        return false
      }
      const slot = slotOf(arrival)
      const theirs = [...connections.values()].filter(({ key }) => key === arrival.key)
      const same = theirs.filter((connection) => slotOf(connection) === slot)
      const [before] = same
      const { key, type, name, image, userId, limited, tab } = arrival
      const connection = add(
        accept(),
        {
          key,
          type,
          name,
          image,
          userId,
          limited,
          tab,
          until,
          id: theirs[0]?.id ?? randomHex(16),
          openedAt: now,
          used: before?.used ?? 0,
          status: before?.status ?? "present",
          metadata: before?.metadata ?? null,
          cursor: before?.cursor ?? null,
          selection: before?.selection ?? null
        },
        false
      )
      connection.typing = before?.typing ?? null
      // A page shares its values as soon as it's connected, so the room has to know what it takes.
      if (!sends) {
        decide(ref, byPerson(live(now)).size, live(now).length, now)
      }
      for (const old of same) {
        end(old, "RENEWED")
      }
      // Its page shares its values as soon as it's connected, so others see both together.
      touch(connection)
      flushIn(limits.batchMs)
      schedule()
      return true
    },
    message(socket, data) {
      const connection = connections.get(socket)
      const now = Date.now()
      if (!connection || !ref) {
        return
      }
      if (connection.until <= now) {
        end(connection, "ENDED")
        return
      }
      const message = mayGoOn(connection, now) && typeof data === "string" ? readPageMessage(data) : null
      if (!message) {
        return
      }
      if (message.used) {
        lastUse = Math.max(now, lastUse + 1)
        connection.used = lastUse
      }
      connection.status = message.status ?? connection.status
      if (message.metadata) {
        takeMetadata(connection, rulesOf(ref), message.metadata)
      }
      if (message.cursor !== undefined && sends?.cursors) {
        connection.cursor = message.cursor
      }
      if (message.signal && sends?.cursors && rulesOf(ref).directCursors) {
        pairing.relay(live(now), connection, message.signal)
      }
      if (message.selection !== undefined && sends?.textSelections) {
        connection.selection = message.selection
      }
      if (message.typing !== undefined && sends?.typing) {
        connection.typing = message.typing
        typed.add(connection.id)
      }
      touch(connection)
      // At once, unless pages just heard something. Then it goes with whatever else changes until the next message.
      const wait = flushedAt + batchMs(share) - now
      if (wait <= 0) {
        flush()
      } else {
        flushIn(wait)
      }
    },
    closed(socket) {
      const connection = connections.get(socket) ?? missed(socket)
      if (connection) {
        forget(connection)
        if (connections.size === 0) {
          schedule()
        }
      }
    },
    wake() {
      alarm = null
      sweep(Date.now())
      flush()
      schedule()
    },
    list() {
      return [...byPerson(live(Date.now())).values()].map((tabs) => {
        const { id, type, name, image, status, metadata } = showPerson(tabs, sends ?? sendsNothing)
        return { id, type, name, image, status, metadata, userId: tabs[0]?.userId ?? null }
      })
    },
    disconnect(userId) {
      admission.end(userId, Date.now())
      for (const connection of Array.from(connections.values())) {
        if (userId === null || connection.userId === userId) {
          end(connection, "ENDED")
        }
      }
      flush()
      schedule()
    }
  }
}
