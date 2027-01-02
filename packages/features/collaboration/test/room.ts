import * as Y from "yjs"
import type { Channel, RecordHandle, Welcome } from "../src/client.js"
import { schemaBytes, type Schema } from "../src/schema.js"
import { counter, join, readCounter, tags, type Packet } from "../src/wire.js"
import { documentOf } from "../src/yjs.js"

export function fixture<S extends Schema>(schema: S, seed?: Uint8Array) {
  const server = new Y.Doc()
  if (seed) {
    Y.applyUpdate(server, seed)
  }
  const writer = new Uint8Array(16).fill(20)
  const welcome: Welcome = {
    type: "welcome",
    generation: "ab".repeat(16),
    id: 5,
    canEdit: true,
    ttl: 900000,
    schema: [...schemaBytes(schema)],
    presence: 1,
    active: 1,
    watching: false,
    color: null
  }
  const outbound: Packet[] = []
  let channel: Channel
  function connect() {
    channel.start({ ...welcome })
  }
  const room: RecordHandle<S> = {
    schema,
    open: () => () => undefined,
    snapshot: () => ({
      connection: "open",
      others: [],
      visibleOthers: [],
      canPublish: true,
      showReconnecting: false,
      canEdit: true,
      color: null
    }),
    subscribe: () => () => undefined,
    update: () => undefined,
    move: () => undefined,
    attach(value) {
      channel = value
    },
    send(p) {
      outbound.push(p)
    },
    reconnect() {
      channel.offline()
      connect()
    },
    release() {
      channel.close()
    }
  }
  const doc = documentOf<S>(room as Parameters<typeof documentOf<S>>[0])
  let head = 0n
  function packet(tag: number, body: Uint8Array) {
    channel.message({ tag, body })
  }
  function next(tag: number) {
    const sent = outbound.shift()
    if (!sent || sent.tag !== tag) {
      throw new Error("Missing expected packet " + tag)
    }
    return sent.body
  }
  function base() {
    const request = next(tags.open)
    const resume = request[0] === 1
    const clientOffset = 19 + schemaBytes(schema).length
    const reader = new DataView(request.buffer, request.byteOffset).getUint32(clientOffset, true) === 0
    packet(
      tags.base,
      join(
        Uint8Array.of(resume ? 1 : 0),
        counter(head),
        reader ? new Uint8Array(16) : writer,
        counter(900000n),
        Y.encodeStateAsUpdate(server)
      )
    )
  }
  function save(drop = false) {
    const batch = next(tags.change)
    Y.applyUpdate(server, batch.slice(24))
    const seq = readCounter(batch, 16)
    head++
    const receipt = join(writer, counter(seq), counter(head))
    if (!drop) {
      packet(tags.saved, receipt)
    }
    return { batch, receipt }
  }
  function remote(run: (d: Y.Doc) => void) {
    server.once("update", (update: Uint8Array) => {
      head++
      packet(tags.applied, join(counter(head), update))
    })
    server.transact(() => run(server))
  }
  return {
    welcome,
    doc,
    room,
    connect,
    base,
    save,
    remote,
    packet,
    server,
    outbound,
    next,
    writer,
    disconnect() {
      channel.offline()
    },
    close() {
      channel.close()
    }
  }
}
