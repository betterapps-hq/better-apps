import { z } from "zod"
import { readCursor, cursorFrame, type Cursor } from "./cursor.js"
import { DurableDocument, token, type Session, type Storage } from "./durableDocument.js"
import type { Guard } from "./host.js"
import { frames, join, receiver, type Packet } from "./wire.js"

// Small structural subset of Workers' hibernating WebSocket API.
type Socket = WebSocket & { serializeAttachment(data: unknown): void; deserializeAttachment(): unknown }
type Context = {
  storage: Storage
  acceptWebSocket(ws: Socket): void
  setWebSocketAutoResponse(pair: unknown): void
  getWebSockets(): Socket[]
}
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown
declare const WebSocketPair: new () => { 0: Socket; 1: Socket }
type Grant = Session & {
  guard: Guard
  name: string
  person: string
  color?: string
  tab: string
  observer: boolean
  hidden: boolean
  ttl: number
  presence: number
  limits: number[]
  schema: number[]
  seed: number[]
  validate: boolean
  validateMetadata: boolean
}
const activity = z.strictObject({
  away: z.boolean().optional(),
  typing: z.boolean().optional(),
  selection: z.json().optional(),
  metadata: z.json().optional()
})
type Member = Omit<Grant, "seed" | "schema" | "guard" | "validate" | "validateMetadata"> & {
  generation: string
  id: number
  expires: number
  state: z.infer<typeof activity>
}
type Ticket = { expires: number; grant: Member }
const deny = (status = 403) => new Response(null, { status })
function allowedState(value: Member["state"], active: number) {
  const state = { ...value }
  if (active < 16) {
    delete state.metadata
  }
  if (active % 16 < 8) {
    delete state.selection
  }
  if (active % 8 < 4) {
    delete state.typing
  }
  return state
}
function entry(peer: Member) {
  return { id: peer.id, person: peer.person, name: peer.name, color: peer.color ?? null, state: peer.state }
}
function prefix(id: number) {
  const parts = []
  while (id >= 128) {
    parts.push(128 + (id % 128))
    id = Math.floor(id / 128)
  }
  return Uint8Array.of(...parts, id)
}

/** Bind one SQLite Durable Object per room. Only the upgrade route may be forwarded from the public Worker. */
export class CollaborationRoom {
  private visible = 0
  private peers = new Map<Socket, Member>()
  private cursors = new Map<Socket, Cursor>()
  private incoming = new WeakMap<Socket, ReturnType<typeof receiver>>()
  private doc: DurableDocument
  private get kv() {
    return this.ctx.storage.kv
  }
  constructor(private ctx: Context) {
    this.doc = new DurableDocument(ctx.storage)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
    for (const socket of ctx.getWebSockets()) {
      const peer = socket.deserializeAttachment() as Member
      this.add(socket, peer)
    }
  }
  private send(socket: Socket, packet: Packet) {
    const peer = this.peers.get(socket)
    if (peer) {
      for (const frame of frames(packet, peer.generation)) {
        socket.send(frame)
      }
    }
  }
  private add(socket: Socket, peer: Member) {
    this.peers.set(socket, peer)
    if (!peer.hidden && peer.presence) {
      this.visible++
    }
  }
  private active(peer: Member) {
    let bits = peer.presence
    peer.limits.forEach((limit, i) => {
      const bit = 2 ** (i + 1)
      if (limit && this.visible > limit && Math.floor(bits / bit) % 2) {
        bits -= bit
      }
    })
    return bits
  }
  private signals() {
    const watching = [...this.peers.values()].some((peer) => peer.hidden)
    for (const [socket, p] of this.peers) {
      if (socket.readyState === 1) {
        const active = this.active(p)
        if (active % 4 < 2) {
          this.cursors.delete(socket)
        }
        socket.send(JSON.stringify({ type: "signals", active, watching }))
      }
    }
  }
  private async schedule(at: number) {
    if (((await this.ctx.storage.getAlarm()) ?? Infinity) > at) {
      await this.ctx.storage.setAlarm(at)
    }
  }
  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname
    const method = req.method
    const guard = this.kv.get<Guard>("guard")
    const fence = this.kv.get<string>("fence")
    if (path.endsWith("/connections")) {
      if (!guard || fence || req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return deny()
      }
      const protocol = req.headers.get("sec-websocket-protocol") ?? ""
      const match = /^better-apps-collaboration, *ticket\.([a-f0-9]{32})$/.exec(protocol)
      if (!match) {
        return deny()
      }
      const key = "ticket:" + match[1]
      const ticket = this.kv.get<Ticket>(key)
      this.kv.delete(key)
      if (!ticket || ticket.expires <= Date.now() || ticket.grant.generation !== guard.generation) {
        return deny()
      }
      const peer = ticket.grant
      const { 0: client, 1: socket } = new WebSocketPair()
      this.ctx.acceptWebSocket(socket)
      socket.serializeAttachment(peer)
      this.add(socket, peer)
      const schema = this.kv.get<number[]>("schema")
      socket.send(
        JSON.stringify({
          type: "welcome",
          id: peer.id,
          generation: guard.generation,
          canEdit: peer.edit,
          ttl: peer.ttl,
          schema,
          presence: peer.presence,
          observer: peer.observer,
          active: this.active(peer),
          watching: false,
          color: peer.color ?? null
        })
      )
      const members = []
      const active = this.active(peer)
      for (const [other, p] of this.peers) {
        if (p.actor === peer.actor) {
          if (other !== socket && p.tab === peer.tab) {
            other.close(4001, "Replaced")
          }
          continue
        }
        if (!peer.hidden && peer.presence && p.presence && other.readyState === 1) {
          other.send(JSON.stringify({ type: "join", member: entry(peer) }))
        }
        if (!p.hidden && p.presence && peer.presence) {
          const cursor = active % 4 >= 2 ? this.cursors.get(other) : undefined
          members.push({
            ...entry(p),
            state: allowedState(p.state, active),
            ...(cursor ? { position: [...cursorFrame(cursor, null, 0)] } : {})
          })
        }
      }
      socket.send(JSON.stringify({ type: "roster", members, complete: true }))
      this.signals()
      return new Response(null, {
        status: 101,
        headers: { "sec-websocket-protocol": "better-apps-collaboration" },
        webSocket: client
      } as ResponseInit)
    }
    // The rest of this API is reachable only over the private binding.
    if (method === "GET") {
      if (path.endsWith("/document")) {
        return new Response(this.doc.snapshot().slice())
      }
      if (path.endsWith("/members")) {
        return Response.json([...this.peers.values()].filter((p) => !p.hidden && p.presence).map(entry))
      }
      return guard ? Response.json({ guard, fence: fence ?? null }) : deny(404)
    }
    if (method === "DELETE") {
      if (!fence || req.headers.get("if-match") !== JSON.stringify(fence)) {
        return deny(412)
      }
      if (!path.endsWith("/fence")) {
        this.ctx.storage.transactionSync(() => {
          for (const [key] of this.kv.list({ prefix: "" })) {
            this.kv.delete(key)
          }
        })
      } else {
        this.kv.delete("fence")
      }
      return deny(204)
    }
    if (fence) {
      return deny(409)
    }
    if (method === "PUT" && !path.endsWith("/fence")) {
      const { key } = (await req.json()) as { key: string }
      const current = this.kv.get<Guard>("guard") ?? { key, generation: token(), epoch: 1 }
      if (current.key !== key || this.kv.get("fence")) {
        return deny(409)
      }
      this.kv.put("guard", current)
      return Response.json(current)
    }
    const data = (await req.json()) as Grant & { operation: string }
    const current = this.kv.get<Guard>("guard")
    if (
      !current ||
      this.kv.get("fence") ||
      current.generation !== data.guard.generation ||
      current.epoch !== data.guard.epoch
    ) {
      return deny(409)
    }
    if (method === "PUT" && path.endsWith("/fence")) {
      this.ctx.storage.transactionSync(() => {
        this.kv.put("guard", { ...current, epoch: current.epoch + 1 })
        this.kv.put("fence", data.operation)
        for (const [key] of this.kv.list({ prefix: "ticket:" })) {
          if (key.startsWith("ticket:")) {
            this.kv.delete(key)
          }
        }
      })
      for (const socket of this.peers.keys()) {
        socket.close(4000, "Access changed")
      }
      this.peers.clear()
      this.cursors.clear()
      this.visible = 0
      return deny(204)
    }
    if (method !== "POST" || !path.endsWith("/tickets")) {
      return deny(404)
    }
    const { seed, schema, validate, validateMetadata, guard: checked, ...claims } = data
    if (validate || validateMetadata || !this.doc.initialize(schema, seed)) {
      return deny(409)
    }
    const ticket = token()
    const now = Date.now()
    const id = (this.kv.get<number>("next") ?? 0) + 1
    this.kv.put("next", id)
    this.kv.put("ticket:" + ticket, {
      expires: now + 30000,
      grant: { ...claims, generation: checked.generation, id, expires: now + claims.ttl, state: {} }
    })
    await this.schedule(now + 30000)
    return Response.json({ ticket })
  }
  webSocketMessage(socket: Socket, message: string | ArrayBuffer) {
    const peer = this.peers.get(socket)
    if (socket.readyState !== 1 || !peer || peer.expires <= Date.now() || this.kv.get("fence")) {
      socket.close(4000, "Rejoin")
      return
    }
    try {
      const bytes = typeof message === "string" ? null : new Uint8Array(message)
      if (bytes && bytes[0]! >= 64) {
        const receive = this.incoming.get(socket) ?? receiver(peer.generation)
        this.incoming.set(socket, receive)
        const packet = receive(bytes)
        if (!packet) {
          return
        }
        const reply = this.doc.receive(peer, packet, (update) => {
          for (const [other, p] of this.peers) {
            if (other !== socket && other.readyState === 1 && p.opened) {
              this.send(other, update)
            }
          }
        })
        socket.serializeAttachment(peer)
        this.send(socket, reply)
        return
      }
      if (peer.observer || !peer.presence) {
        throw new Error()
      }
      const active = this.active(peer)
      let outgoing: Uint8Array | string
      if (typeof message === "string") {
        if (message.length > 4096) {
          throw new Error()
        }
        const state = allowedState(activity.parse(JSON.parse(message)), active)
        peer.state = state
        socket.serializeAttachment(peer)
        outgoing = JSON.stringify({ type: "state", id: peer.id, state })
      } else {
        if (!bytes || active % 4 < 2) {
          return
        }
        const last = this.cursors.get(socket)
        if (bytes[0] === 16 && !last) {
          // Hibernation drops volatile cursor targets. Request a clean baseline.
          socket.close(4000, "Rejoin")
          return
        }
        outgoing = join(bytes.slice(0, 1), prefix(peer.id), bytes.slice(1))
        const { cursor } = readCursor(outgoing, () => last ?? null)
        if (cursor) {
          this.cursors.set(socket, cursor)
        } else {
          this.cursors.delete(socket)
        }
      }
      for (const [other, p] of this.peers) {
        if (other.readyState === 1 && peer.actor !== p.actor && p.presence) {
          other.send(typeof outgoing === "string" ? outgoing : outgoing.slice())
        }
      }
    } catch {
      socket.close(4002, "Invalid message")
    }
  }
  webSocketError(socket: Socket) {
    this.webSocketClose(socket)
  }
  webSocketClose(socket: Socket) {
    const peer = this.peers.get(socket)
    this.peers.delete(socket)
    this.cursors.delete(socket)
    if (peer && !peer.hidden && peer.presence) {
      this.visible--
      for (const [other, p] of this.peers) {
        if (other.readyState === 1 && peer.actor !== p.actor) {
          other.send(JSON.stringify({ type: "leave", id: peer.id }))
        }
      }
    }
    this.signals()
  }
  async alarm() {
    let next = this.doc.expire()
    for (const [key, t] of this.kv.list<Ticket>({ prefix: "ticket:" })) {
      if (!key.startsWith("ticket:")) {
        continue
      }
      if (t.expires <= Date.now()) {
        this.kv.delete(key)
      } else {
        next = Math.min(next, t.expires)
      }
    }
    for (const [socket, p] of this.peers) {
      if (p.expires <= Date.now()) {
        socket.close(4000, "Rejoin")
      } else {
        next = Math.min(next, p.expires)
      }
    }
    if (Number.isFinite(next)) {
      await this.schedule(next)
    }
  }
}

export type RoomNamespace = { getByName(name: string): { fetch(request: Request): Promise<Response> } }
/** Forward a trusted control request to the room named in its path. Never expose this on a public route. */
export async function dispatchRoomRequest(rooms: RoomNamespace, request: Request) {
  const url = new URL(request.url)
  const id = /^\/rooms\/([a-f0-9]{64})(?:\/|$)/.exec(url.pathname)?.[1]
  if (!id) {
    return new Response(null, { status: 404 })
  }
  return rooms.getByName(id).fetch(request)
}
/** Only same-origin WebSocket upgrades reach the public connection route. The object checks the ticket. */
export async function upgradeRoom(rooms: RoomNamespace, req: Request, origin: string) {
  if (
    req.method !== "GET" ||
    req.headers.get("origin") !== origin ||
    req.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
    !/^\/rooms\/[a-f0-9]{64}\/connections$/.test(new URL(req.url).pathname)
  ) {
    return new Response(null, { status: 403 })
  }
  return dispatchRoomRequest(rooms, req)
}
