import { z } from "zod"
import { cursorFrame, readCursor, type Cursor } from "./cursor.js"
import { checkRooms, signals, type Rooms, type Ref, type Ticket, type FieldsOf, type Schema } from "./schema.js"
import { frames, receiver, type Packet } from "./wire.js"
export { smoothCursor, type Cursor } from "./cursor.js"
export type { Ticket, Ref, Schema, RoomRules, Rooms, FieldsOf } from "./schema.js"
const activity = z.object({
  away: z.boolean().optional(),
  typing: z.boolean().optional(),
  selection: z.json().optional(),
  metadata: z.json().optional()
})
const member = z.object({
  id: z.number(),
  name: z.string(),
  person: z.string(),
  color: z.string().nullable(),
  state: activity
})
const delivery = { active: z.number(), watching: z.boolean() }
const control = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("welcome"),
    generation: z.string().regex(/^[0-9a-f]{32}$/),
    canEdit: z.boolean(),
    id: z.number(),
    ttl: z.number(),
    observer: z.boolean().optional(),
    color: z.string().nullable(),
    ...delivery,
    presence: z.number(),
    schema: z.array(z.number())
  }),
  z.object({ type: z.literal("signals"), ...delivery }),
  z.object({ type: z.literal("join"), member }),
  z.object({
    type: z.literal("roster"),
    members: z.array(member.extend({ position: z.array(z.number()).optional() }))
  }),
  z.object({ type: z.literal("leave"), id: z.number() }),
  z.object({ type: z.literal("state"), id: z.number(), state: activity })
])
export type Activity = z.infer<typeof activity>
export type Participant = z.infer<typeof member> & { cursor: Cursor | null }
export type Connection = "connecting" | "open" | "reconnecting" | "refused" | "closed"
export type VisibleParticipant = Pick<Participant, "name" | "person" | "color" | "cursor">
export type RoomState = {
  connection: Connection
  others: readonly Participant[]
  canEdit: boolean
  canPublish: boolean
  color: string | null
  /** Avatars and cursors to draw, including the last positions during a short reconnect. */
  visibleOthers: readonly VisibleParticipant[]
  /** True once a reconnect has lasted two seconds. */
  showReconnecting: boolean
}
export type Welcome = Extract<z.infer<typeof control>, { type: "welcome" }>
export type Channel = {
  start: (welcome: Welcome) => void
  message: (message: Packet) => void
  offline: () => void
  close: () => void
  pending: () => boolean
}
export type ClientOptions<R extends Rooms> = {
  subjects: R
  connect: (input: Ref & { tab: string }) => Promise<Ticket>
  socket?: (url: string, protocols: string[]) => WebSocket
}
export type RecordHandle<S extends Schema> = {
  schema: S
  open(): () => void
  snapshot(): RoomState
  subscribe(listener: () => void): () => void
  update(patch: Activity): void
  move(cursor: Cursor | null): void
  attach(channel: Channel): void
  send(p: Packet): void
  reconnect(): void
  release(): void
}
export function createCollaborationClient<const R extends Rooms>(options: ClientOptions<R>) {
  checkRooms(options.subjects)
  const cache = new Map<string, RecordHandle<Schema>>()
  const tab = crypto.randomUUID()
  let disposed = false
  function record<K extends keyof R & string>(ref: {
    subjectType: K
    subjectId: string
  }): RecordHandle<FieldsOf<R[K]>> {
    if (disposed || !Object.hasOwn(options.subjects, ref.subjectType)) {
      throw new Error("Unknown collaboration record.")
    }
    const key = JSON.stringify([ref.subjectType, ref.subjectId])
    let current = cache.get(key)
    if (!current) {
      current = createRecord(options, ref, tab, () => cache.delete(key))
      cache.set(key, current)
    }
    return current as RecordHandle<FieldsOf<R[K]>>
  }
  return {
    record,
    dispose() {
      disposed = true
      for (const r of cache.values()) {
        r.release()
      }
      cache.clear()
    }
  }
}
function createRecord(options: ClientOptions<Rooms>, ref: Ref, tab: string, remove: () => void): RecordHandle<Schema> {
  const rule = options.subjects[ref.subjectType]!
  const peers = new Map<number, Participant>()
  const subscriptions = new Set<() => void>()
  let state: RoomState = {
    connection: "closed",
    others: [],
    visibleOthers: [],
    showReconnecting: false,
    canEdit: false,
    canPublish: false,
    color: null
  }
  // Only the display can use these positions. A new socket has its own IDs and cursor deltas.
  const held = new Map<string, VisibleParticipant>()
  let grace: ReturnType<typeof setTimeout> | undefined
  let previous: Welcome | undefined
  let channel: Channel | undefined, welcome: Welcome | undefined, socket: WebSocket | undefined
  let references = 0,
    attempt = 0,
    epoch = 0,
    disposed = false
  let local: Activity = {},
    last: Cursor | null = null,
    sent: Cursor | null = null,
    seq = 0
  let renewal: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined
  let typing: ReturnType<typeof setTimeout> | undefined, moveTimer: ReturnType<typeof setTimeout> | undefined
  let lastMove = -Infinity
  function filtered(value: Activity): Activity {
    const active = welcome?.active ?? 0
    const state = { ...value }
    if (active % 8 < 4) {
      delete state.typing
    }
    if (active % 16 < 8) {
      delete state.selection
    }
    if (active < 16) {
      delete state.metadata
    }
    return state
  }
  function sendActivity(patch: Activity) {
    if (welcome && !welcome.observer && Object.keys(filtered(patch)).length) {
      socket?.send(JSON.stringify(filtered(local)))
    }
  }
  function applyDelivery() {
    if (!welcome) {
      return
    }
    const cursors = welcome.active % 4 >= 2
    for (const [key, peer] of peers) {
      peers.set(key, { ...peer, state: filtered(peer.state), cursor: cursors ? peer.cursor : null })
    }
    if (!cursors) {
      for (const [key, peer] of held) {
        held.set(key, { ...peer, cursor: null })
      }
      sent = null
    }
    transmit()
  }
  function publish(connection = state.connection) {
    const grouped = new Map<string, Participant>()
    for (const peer of peers.values()) {
      grouped.set(peer.person, peer)
    }
    const others = [...grouped.values()]
    let visibleOthers: readonly VisibleParticipant[] = others
    if (held.size) {
      const visible = new Map(held)
      for (const peer of others) {
        const prior = held.get(peer.person)
        visible.set(peer.person, !peer.cursor && prior?.cursor ? { ...peer, cursor: prior.cursor } : peer)
      }
      visibleOthers = [...visible.values()]
    }
    state = {
      connection,
      others,
      visibleOthers,
      showReconnecting: connection === "reconnecting" && grace === undefined,
      color: welcome?.color ?? previous?.color ?? null,
      canPublish: !!welcome && !welcome.observer,
      canEdit: welcome?.canEdit ?? false
    }
    for (const listener of subscriptions) {
      listener()
    }
  }
  function transmit() {
    if (!welcome || welcome.observer || welcome.active % 4 < 2 || (!peers.size && !welcome.watching) || !socket) {
      return
    }
    const elapsed = performance.now() - lastMove
    const interval = Math.max(20, Math.min(1000, peers.size * 3))
    if (elapsed < interval || socket.bufferedAmount > 65536) {
      moveTimer ??= setTimeout(
        () => {
          moveTimer = undefined
          transmit()
        },
        Math.max(10, interval - elapsed)
      )
      return
    }
    if (last === sent) {
      return
    }
    socket.send(cursorFrame(last, sent, seq++))
    sent = last
    lastMove = performance.now()
  }
  let idle: ReturnType<typeof setTimeout> | undefined
  function heartbeat() {
    clearTimeout(idle)
    if (welcome) {
      idle = setTimeout(() => {
        if (socket?.readyState === 1) {
          socket.send("ping")
          idle = setTimeout(reconnect, 3000)
        }
      }, 8000)
    }
  }
  function leave() {
    clearTimeout(idle)
    epoch++
    clearTimeout(renewal)
    clearTimeout(retry)
    clearTimeout(moveTimer)
    moveTimer = undefined
    socket?.close()
    socket = undefined
    welcome = undefined
    sent = null
    peers.clear()
  }
  function clearGrace() {
    clearTimeout(grace)
    grace = undefined
    held.clear()
    previous = undefined
  }
  function release() {
    disposed = true
    clearGrace()
    leave()
    clearTimeout(typing)
    channel?.close()
    publish("closed")
    subscriptions.clear()
    remove()
  }
  function reconnect() {
    if (disposed) {
      return
    }
    // Keep one deadline across retries, even if a stale owner briefly accepts a connection.
    if (state.connection !== "reconnecting") {
      previous = welcome
      for (const { person, name, color, cursor } of state.visibleOthers) {
        held.set(person, { person, name, color, cursor })
      }
      grace ??= setTimeout(() => {
        clearGrace()
        publish()
      }, 2000)
    }
    leave()
    channel?.offline()
    publish("reconnecting")
    retry = setTimeout(
      () => void connect(),
      Math.min(15000, 100 * 2 ** Math.min(attempt++, 8)) * (1 + Math.random() / 2)
    )
  }
  async function connect() {
    const run = ++epoch
    let ticket: Ticket
    try {
      ticket = await options.connect({ ...ref, tab })
    } catch (e) {
      if (run !== epoch) {
        return
      }
      if (
        e instanceof TypeError ||
        (e &&
          typeof e === "object" &&
          "code" in e &&
          (e.code === "NETWORK_ERROR" ||
            e.code === "INTERNAL_ERROR" ||
            ("status" in e && typeof e.status === "number" && e.status >= 500) ||
            e.code === "RATE_LIMITED"))
      ) {
        reconnect()
        return
      }
      clearGrace()
      channel?.close()
      publish("refused")
      return
    }
    if (run !== epoch) {
      return
    }
    const protocols = ["better-apps-collaboration", "ticket." + ticket.ticket]
    const ws = options.socket?.(ticket.url, protocols) ?? new WebSocket(ticket.url, protocols)
    ws.binaryType = "arraybuffer"
    socket = ws
    let receive: ReturnType<typeof receiver>
    renewal = setTimeout(reconnect, 30000)
    ws.onclose = () => {
      if (run === epoch) {
        reconnect()
      }
    }
    ws.onmessage = (event) => {
      if (run !== epoch) {
        return
      }
      try {
        heartbeat()
        if (event.data === "pong") {
          return
        }
        if (typeof event.data === "string") {
          const message = control.parse(JSON.parse(event.data))
          switch (message.type) {
            case "welcome": {
              if (
                previous &&
                (previous.generation !== message.generation ||
                  previous.presence !== message.presence ||
                  previous.observer !== message.observer ||
                  previous.canEdit !== message.canEdit)
              ) {
                clearGrace()
              }
              welcome = message
              heartbeat()
              if (message.observer) {
                clearTimeout(typing)
                last = null
                local = {}
              }
              receive = receiver(message.generation)
              attempt = 0
              clearTimeout(renewal)
              renewal = setTimeout(reconnect, Math.max(1, message.ttl - 1000))
              applyDelivery()
              publish("open")
              sendActivity(local)
              channel?.start(message)
              return
            }
            case "signals": {
              if (!welcome) {
                return
              }
              const prior = welcome.active
              welcome = { ...welcome, active: message.active, watching: message.watching }
              if (prior !== message.active) {
                applyDelivery()
              } else {
                transmit()
              }
              if (message.active > prior) {
                sendActivity(local)
              }
              break
            }
            case "roster":
              for (const { position, ...person } of message.members) {
                // The initial page carries complete positions. The member supplies the sender id.
                const cursor = position
                  ? readCursor(Uint8Array.of(position[0]!, 0, ...position.slice(1)), () => null).cursor
                  : null
                if (cursor && held.has(person.person)) {
                  held.set(person.person, { name: person.name, person: person.person, color: person.color, cursor })
                }
                peers.set(person.id, { ...person, cursor })
              }
              transmit()
              break
            case "join":
              peers.set(message.member.id, { ...message.member, cursor: null })
              sent = null
              transmit()
              break
            case "leave":
              // During handoff a peer can leave an intermediate socket before the new owner is ready.
              peers.delete(message.id)
              break
            case "state": {
              const peer = peers.get(message.id)
              if (peer) {
                peers.delete(message.id)
                peers.set(message.id, { ...peer, state: message.state })
              }
              break
            }
          }
        } else {
          const bytes = new Uint8Array(event.data)
          if (bytes[0]! >= 64) {
            const p = receive(bytes)
            if (p) {
              channel?.message(p)
            }
            if (!references && !channel?.pending()) {
              release()
            }
            return
          }
          const { id, cursor } = readCursor(bytes, (key) => peers.get(key)?.cursor ?? null)
          const peer = peers.get(id)
          if (peer) {
            if (held.has(peer.person)) {
              held.set(peer.person, { name: peer.name, person: peer.person, color: peer.color, cursor })
            }
            peers.delete(id)
            peers.set(id, { ...peer, cursor })
          }
        }
        publish()
      } catch {
        reconnect()
      }
    }
  }
  function update(patch: Activity) {
    const allowed = signals(rule)
    if (
      welcome?.observer ||
      !allowed ||
      (patch.typing !== undefined && !(allowed % 8 >= 4)) ||
      (patch.selection !== undefined && allowed % 16 < 8) ||
      (patch.metadata !== undefined && allowed < 16)
    ) {
      throw new Error("Presence signal is disabled.")
    }
    local = activity.parse({ ...local, ...patch })
    sendActivity(patch)
    if (patch.typing !== undefined) {
      clearTimeout(typing)
      if (patch.typing) {
        typing = setTimeout(() => update({ typing: false }), 3000)
      }
    }
  }
  return {
    schema: rule.sharedFields ?? {},
    open() {
      if (disposed) {
        throw new Error("Record has been released.")
      }
      if (references++ === 0 && !socket && !retry) {
        publish("connecting")
        void connect()
      }
      let active = true
      return () => {
        if (!active) {
          return
        }
        active = false
        if (--references === 0 && !channel?.pending()) {
          queueMicrotask(() => {
            if (!references && !disposed && !channel?.pending()) {
              release()
            }
          })
        }
      }
    },
    snapshot: () => state,
    subscribe(listener) {
      subscriptions.add(listener)
      return () => {
        subscriptions.delete(listener)
      }
    },
    update,
    move(point) {
      if (welcome?.observer || signals(rule) % 4 < 2) {
        throw new Error("Cursors are disabled.")
      }
      last = point ? { ...point } : null
      transmit()
    },
    attach(value) {
      channel = value
      if (welcome) {
        value.start(welcome)
      }
    },
    send(p) {
      if (!socket || !welcome) {
        return
      }
      for (const chunk of frames(p, welcome.generation)) {
        socket.send(chunk)
      }
    },
    reconnect,
    release
  }
}
