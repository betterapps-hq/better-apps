// Who may open a connection: tickets that work once, how often someone asked, and who the app disconnected. A room with
// nobody connected can sleep and lose what's in memory, so all of it is also in the room's storage.
import type { Arrival } from "./adapter.js"
import { limits } from "./limits.js"

/** What a room keeps while it sleeps: a few small JSON values. */
export interface RoomStore {
  entries(): Iterable<readonly [string, unknown]>
  put(key: string, value: unknown): void
  remove(key: string): void
}

/** Someone who was let in and hasn't connected yet. */
export interface Ticket {
  id: string
  arrival: Arrival
  expiresAt: number
}

const minute = 60_000
// A check that began more than a minute ago is refused anyway, so a `disconnect` has nothing left to do after this.
const keepEnded = limits.ticketMs + minute
const everyone = "everyone"
const endedKey = (userId: string | null) => (userId === null ? everyone : `user:${userId}`)

/** Random hexadecimal digits, two for each byte. */
export function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  )
}

/** Keeps a room's tickets, how often people asked, and disconnects. */
export function createAdmission(store: RoomStore) {
  const tickets = new Map<string, Ticket>()
  const asked = new Map<string, number[]>()
  const ended = new Map<string, number>()
  for (const [key, value] of store.entries()) {
    const [kind, name] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)]
    if (kind === "ticket") {
      tickets.set(name, value as Ticket)
    } else if (kind === "asked") {
      asked.set(name, value as number[])
    } else if (kind === "ended") {
      ended.set(name, value as number)
    }
  }

  const cancel = (ticket: Ticket) => {
    tickets.delete(ticket.id)
    store.remove(`ticket/${ticket.id}`)
  }

  return {
    /** Tickets nobody has used yet, the oldest first. */
    tickets: (): Ticket[] => [...tickets.values()].sort((a, b) => a.expiresAt - b.expiresAt),
    /** Whether someone's access was checked too long ago, or before they were disconnected. */
    isOutdated({ checkedAt, userId }: Pick<Arrival, "checkedAt" | "userId">, now: number): boolean {
      const endedAt = Math.max(ended.get(everyone) ?? 0, userId === null ? 0 : (ended.get(endedKey(userId)) ?? 0))
      // The app's server and the room may be on different machines, so a check that seems to begin just after counts too.
      return checkedAt < now - limits.ticketMs || (endedAt > 0 && checkedAt < endedAt + limits.clockSkewMs)
    },
    /** Counts someone's request to join, and says whether they've made too many in the last minute. */
    asksTooOften(key: string, now: number): boolean {
      const recent = (asked.get(key) ?? []).filter((at) => at > now - minute)
      const isTooOften = recent.length >= limits.joinsPerMinute
      if (!isTooOften) {
        asked.set(key, [...recent, now])
        store.put(`asked/${key}`, [...recent, now])
      }
      return isTooOften
    },
    issue(arrival: Arrival, now: number): Ticket {
      const ticket = { id: randomHex(32), arrival, expiresAt: now + limits.ticketMs }
      tickets.set(ticket.id, ticket)
      store.put(`ticket/${ticket.id}`, ticket)
      return ticket
    },
    /** Uses a ticket up, or `null` when it doesn't work any more. */
    use(id: string, now: number): Arrival | null {
      const ticket = tickets.get(id)
      if (!ticket) {
        return null
      }
      cancel(ticket)
      return ticket.expiresAt > now ? ticket.arrival : null
    },
    cancel,
    /** Keeps that everyone, or one user, was disconnected, and cancels their tickets. */
    end(userId: string | null, now: number): void {
      ended.set(endedKey(userId), now)
      store.put(`ended/${endedKey(userId)}`, now)
      for (const ticket of tickets.values()) {
        if (userId === null || ticket.arrival.userId === userId) {
          cancel(ticket)
        }
      }
    },
    /** Forgets what no longer counts, and says when the next of it won't, or `null` when nothing is left. */
    expire(now: number): number | null {
      const ends: number[] = []
      for (const ticket of tickets.values()) {
        if (ticket.expiresAt <= now) {
          cancel(ticket)
        } else {
          ends.push(ticket.expiresAt)
        }
      }
      for (const [key, times] of asked) {
        const end = (times.at(-1) ?? 0) + minute
        if (end <= now) {
          asked.delete(key)
          store.remove(`asked/${key}`)
        } else {
          ends.push(end)
        }
      }
      for (const [key, at] of ended) {
        if (at + keepEnded <= now) {
          ended.delete(key)
          store.remove(`ended/${key}`)
        } else {
          ends.push(at + keepEnded)
        }
      }
      return ends.length === 0 ? null : Math.min(...ends)
    }
  }
}
