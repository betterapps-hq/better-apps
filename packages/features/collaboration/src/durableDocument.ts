import { createHash } from "node:crypto"
import * as Y from "yjs"
import { applyCommitted, roots, validContent } from "./operations.js"
import type { Schema } from "./schema.js"
import { counter, hex, id, join, maxDocument, readCounter, tags, type Packet } from "./wire.js"

export type Storage = {
  kv: {
    get<T>(key: string): T | undefined
    put(key: string, value: unknown): void
    delete(key: string): unknown
    list<T>(options: { prefix: string }): Map<string, T>
  }
  transactionSync(work: () => void): void
  setAlarm(time: number): Promise<void>
  getAlarm(): Promise<number | null>
}
export type Session = { actor: string; edit: boolean; writer?: string; opened?: boolean }
type Writer = {
  actor: string
  client: number
  sequence: bigint
  revision: bigint
  hash: string
  expires: number
  retired?: boolean
}
const ttl = 86400000
const size = 60000
function decode(bytes: Uint8Array) {
  const fields: Record<string, Schema[string]> = {}
  const kinds = ["text", "richText", "map", "array"] as const
  for (let offset = 0; offset < bytes.length;) {
    const n = bytes[offset++]!
    const key = new TextDecoder().decode(bytes.subarray(offset, offset + n))
    offset += n
    const kind = kinds[bytes[offset++]! - 1]
    if (!kind || !n) {
      throw new Error("Invalid field.")
    }
    fields[key] = kind
  }
  return fields
}
export const token = () => crypto.randomUUID().replaceAll("-", "")
export const fault = (tag: number, reason: number) => ({ tag: tags.fault, body: Uint8Array.of(tag, reason) })

/** A SQLite-backed object serializes one room. The snapshot and its latest writer receipt commit together. */
export class DurableDocument {
  constructor(private storage: Storage) {}
  private get kv() {
    return this.storage.kv
  }
  private get revision() {
    return this.kv.get<bigint>("revision") ?? 0n
  }
  snapshot() {
    const n = this.kv.get<number>("parts") ?? 0
    return join(...Array.from({ length: n }, (_, i) => this.kv.get<Uint8Array>("part:" + i)!))
  }
  private save(bytes: Uint8Array) {
    const n = Math.ceil(bytes.length / size)
    const last = this.kv.get<number>("parts") ?? 0
    for (let i = 0; i < n; i++) {
      this.kv.put("part:" + i, bytes.slice(i * size, (i + 1) * size))
    }
    for (let i = n; i < last; i++) {
      this.kv.delete("part:" + i)
    }
    this.kv.put("parts", n)
  }
  initialize(schema: number[], seed: number[]) {
    const existing = this.kv.get<number[]>("schema")
    if (existing) {
      return existing.join() === schema.join()
    }
    if (seed.length > maxDocument) {
      return false
    }
    this.storage.transactionSync(() => {
      this.kv.put("schema", schema)
      if (schema.length) {
        this.save(seed.length ? Uint8Array.from(seed) : Uint8Array.of(0, 0))
      }
    })
    return true
  }
  private writer(key: string, actor: string) {
    const row = this.kv.get<Writer>("writer:" + key)
    return row && row.actor === actor && row.expires > Date.now() ? row : null
  }
  private open(peer: Session, body: Uint8Array, schema: Uint8Array): Packet {
    const data = new DataView(body.buffer, body.byteOffset, body.byteLength)
    const start = 3 + schema.length
    if (data.getUint16(1, true) !== schema.length || hex(body.slice(3, start)) !== hex(schema)) {
      return fault(tags.open, 4)
    }
    const client = data.getUint32(start + 16, true)
    const confirmed = readCounter(body, start + 20)
    const resume = body[0] === 1
    const key = hex(body.slice(start, start + 16))
    if (client && !peer.edit) {
      return fault(tags.open, 1)
    }
    if (
      body[0]! > 1 ||
      confirmed > this.revision ||
      (!resume && (confirmed || body.length !== start + 28)) ||
      (resume && !client && key !== "0".repeat(32))
    ) {
      return fault(tags.open, 5)
    }
    let writer = "0".repeat(32)
    if (client) {
      if (resume) {
        const old = this.writer(key, peer.actor)
        if (!old || old.retired || old.client !== client) {
          return fault(tags.open, 8)
        }
        this.kv.put("writer:" + key, { ...old, expires: Date.now() + ttl })
        writer = key
      } else {
        if (
          this.kv.get("client:" + client) ||
          Y.decodeStateVector(Y.encodeStateVectorFromUpdate(this.snapshot())).has(client)
        ) {
          return fault(tags.open, 7)
        }
        writer = token()
        this.storage.transactionSync(() => {
          this.kv.put("client:" + client, writer)
          this.kv.put("writer:" + writer, {
            client,
            actor: peer.actor,
            sequence: 0n,
            revision: 0n,
            hash: "",
            expires: Date.now() + ttl
          })
        })
      }
    }
    let mode = 0
    let bytes: Uint8Array
    if (!resume) {
      bytes = this.snapshot()
    } else if (confirmed === this.revision) {
      mode = 2
      bytes = new Uint8Array()
    } else {
      mode = 1
      bytes = Y.diffUpdate(this.snapshot(), body.slice(start + 28))
    }
    peer.writer = writer
    peer.opened = true
    return {
      tag: tags.base,
      body: join(Uint8Array.of(mode), counter(this.revision), id(writer), counter(client ? BigInt(ttl) : 0n), bytes)
    }
  }
  receive(peer: Session, { tag, body }: Packet, emit: (p: Packet) => void): Packet {
    const schema = Uint8Array.from(this.kv.get<number[]>("schema") ?? [])
    if (!schema.length) {
      return fault(tag, 1)
    }
    if (tag === tags.open) {
      return this.open(peer, body, schema)
    }
    const writer = hex(body.slice(0, 16))
    const row = this.writer(writer, peer.actor)
    const sequence = readCounter(body, 16)
    if (tag === tags.retire) {
      if (body.length !== 56) {
        return fault(tag, 5)
      }
      if (row) {
        this.kv.put("writer:" + writer, { ...row, retired: true })
      }
      const rejected = row && sequence > row.sequence ? 2 : 0
      const committed = row && sequence === row.sequence && row.hash === hex(body.slice(24))
      return {
        tag: tags.retired,
        body: join(body.slice(0, 24), Uint8Array.of(committed ? 1 : rejected), counter(committed ? row.revision : 0n))
      }
    }
    if (!peer.edit || !peer.opened || writer !== peer.writer || tag !== tags.change) {
      return fault(tag, 1)
    }
    if (!row || row.retired) {
      return fault(tag, 8)
    }
    const bytes = body.slice(24)
    const hash = createHash("sha256").update(bytes).digest("hex")
    if (sequence === row.sequence && hash === row.hash) {
      return { tag: tags.saved, body: join(body.slice(0, 24), counter(row.revision)) }
    }
    if (sequence !== row.sequence + 1n) {
      return fault(tag, 7)
    }
    const doc = new Y.Doc()
    try {
      const fields = decode(schema)
      roots(doc, fields)
      applyCommitted(doc, this.snapshot(), {})
      if (Y.decodeUpdate(bytes).structs.some((item) => item.id.client !== row.client)) {
        return fault(tag, 1)
      }
      applyCommitted(doc, bytes, {})
      if (
        doc.store.pendingStructs ||
        doc.store.pendingDs ||
        !validContent(doc, row.client) ||
        [...doc.share.keys()].some((k) => !Object.hasOwn(fields, k))
      ) {
        return fault(tag, 5)
      }
      const snapshot = Y.encodeStateAsUpdate(doc)
      if (snapshot.length > maxDocument) {
        return fault(tag, 6)
      }
      const revision = this.revision + 1n
      this.storage.transactionSync(() => {
        this.save(snapshot)
        this.kv.put("revision", revision)
        this.kv.put("writer:" + writer, { ...row, sequence, revision, hash, expires: Date.now() + ttl })
      })
      emit({ tag: tags.applied, body: join(counter(revision), bytes) })
      return { tag: tags.saved, body: join(body.slice(0, 24), counter(revision)) }
    } finally {
      doc.destroy()
    }
  }
  expire() {
    let next = Infinity
    for (const [key, row] of this.kv.list<Writer>({ prefix: "writer:" })) {
      if (!key.startsWith("writer:")) {
        continue
      }
      if (row.expires <= Date.now()) {
        this.kv.delete(key)
        this.kv.delete("client:" + row.client)
      } else {
        next = Math.min(next, row.expires)
      }
    }
    return next
  }
}
