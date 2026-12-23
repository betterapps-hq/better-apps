// Rooms in this process's memory, for tests on Node.
import { roomName, type PresenceAdapter } from "./adapter.js"
import { ping, subprotocol, ticketPrefix } from "./protocol.js"
import { createRoom, resolveSubjects, type Room } from "./room.js"

/** The parts of a browser's `WebSocket` presence uses. */
export interface PageSocket extends EventTarget {
  readonly readyState: number
  readonly bufferedAmount: number
  send(data: string): void
  close(code?: number, reason?: string): void
}

/** Opens a WebSocket, as the browser's own `WebSocket` does. */
export type PageSocketConstructor = new (url: string, protocols: string[]) => PageSocket

/** `localPresence()`'s rooms, with a `WebSocket` that opens connections to them. */
export interface LocalPresence extends PresenceAdapter {
  /** Pass it to `createPresenceClient(client, { WebSocket })`, so a test's pages connect to these rooms. */
  WebSocket: PageSocketConstructor
}

interface LocalSocket {
  page: EventTarget
  state: Uint8Array | null
  lastPing: number | null
  /** Closes the page's side. */
  close(code: number, reason: string): void
}

/** An event with the fields a WebSocket's have. Node has no `CloseEvent`. */
const eventWith = (type: string, fields: object) => Object.assign(new Event(type), fields)

function createLocalRoom(subjects: ReturnType<typeof resolveSubjects>): Room<LocalSocket> {
  const store = new Map<string, unknown>()
  let alarm: ReturnType<typeof setTimeout> | undefined
  const room = createRoom<LocalSocket>(
    {
      sockets: () => [],
      send: (socket, message) => {
        queueMicrotask(() => socket.page.dispatchEvent(eventWith("message", { data: message })))
      },
      close: (socket, code, reason) => socket.close(code, reason),
      save: (socket, state) => void (socket.state = state),
      load: (socket) => socket.state,
      lastPing: (socket) => socket.lastPing,
      store: {
        entries: () => [...store],
        put: (key, value) => void store.set(key, value),
        remove: (key) => void store.delete(key)
      },
      clear: () => {
        store.clear()
        clearTimeout(alarm)
      },
      setAlarm: (at) => {
        clearTimeout(alarm)
        alarm = setTimeout(() => room.wake(), Math.max(0, at - Date.now()))
        // A test that's done shouldn't wait for a room to look for dead connections.
        ;(alarm as { unref?: () => void }).unref?.()
      },
      onError: (error) => console.error(error)
    },
    subjects
  )
  return room
}

/**
 * Keeps rooms in memory, for tests on Node. It can't serve a browser, since Node can't answer a WebSocket from a route.
 */
export function localPresence(): LocalPresence {
  // Each room has a name of its own in this address, which only this adapter's `WebSocket` understands.
  const origin = `ws://local-presence-${Math.random().toString(36).slice(2)}`
  const rooms = new Map<string, Room<LocalSocket>>()

  class LocalWebSocket extends EventTarget implements PageSocket {
    readyState = 0
    readonly bufferedAmount = 0
    readonly #room: Room<LocalSocket> | undefined
    readonly #socket: LocalSocket

    constructor(url: string, protocols: string[]) {
      super()
      this.#room = rooms.get(decodeURIComponent(url.slice(url.lastIndexOf("/") + 1)))
      this.#socket = {
        page: this,
        state: null,
        lastPing: null,
        close: (code, reason) => this.#ended(code, reason)
      }
      const ticket = protocols.find((protocol) => protocol.startsWith(ticketPrefix))?.slice(ticketPrefix.length) ?? ""
      queueMicrotask(() => {
        const isIn =
          this.readyState === 0 &&
          protocols.includes(subprotocol) &&
          this.#room?.open(ticket, () => {
            this.readyState = 1
            return this.#socket
          }) === true
        if (isIn) {
          this.dispatchEvent(new Event("open"))
        } else {
          this.#ended(1006, "")
        }
      })
    }

    send(data: string) {
      if (this.readyState !== 1) {
        return
      }
      if (data === ping.request) {
        this.#socket.lastPing = Date.now()
        queueMicrotask(() => this.dispatchEvent(eventWith("message", { data: ping.response })))
      } else {
        queueMicrotask(() => this.#room?.message(this.#socket, data))
      }
    }

    close(code = 1000, reason = "") {
      this.#ended(code, reason)
      this.#room?.closed(this.#socket)
    }

    #ended(code: number, reason: string) {
      if (this.readyState !== 3) {
        this.readyState = 3
        queueMicrotask(() => this.dispatchEvent(eventWith("close", { code, reason })))
      }
    }
  }

  return {
    WebSocket: LocalWebSocket,
    createRooms({ subjects }) {
      const resolved = resolveSubjects(subjects)
      const roomOf = (name: string) => {
        const room = rooms.get(name) ?? createLocalRoom(resolved)
        rooms.set(name, room)
        return room
      }
      return {
        join: async (ref, arrival) => {
          const name = roomName(ref)
          const answer = roomOf(name).join(ref, arrival)
          return "refused" in answer ? answer : { ...answer, room: name, url: `${origin}/${encodeURIComponent(name)}` }
        },
        list: async (ref) => rooms.get(roomName(ref))?.list() ?? [],
        disconnect: async (ref, { userId }) => roomOf(roomName(ref)).disconnect(userId)
      }
    }
  }
}
