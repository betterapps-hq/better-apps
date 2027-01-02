import * as Y from "yjs"
import { z } from "zod"
import { applyCommitted, mutate, type Fields } from "./operations.js"
import { schemaBytes, type Schema, type Ticket } from "./schema.js"
import { counter, frames, hex, id, join, num, readCounter, receiver, tags, type Packet } from "./wire.js"
import { DocumentError } from "./yjs.js"
export { roomHost, type Host, type Guard, type HostedRoom, type HostOptions } from "./host.js"
export type Change = { generation: string; writer: string; sequence: bigint; bytes: Uint8Array; clientId: number }
type ServerOptions<S extends Schema> = { fields: S; admit: () => Promise<Ticket> }

/** Bind admit to the trusted request's current authorization and a document-only ticket. */
export function serverDocuments<S extends Schema>({ fields, admit }: ServerOptions<S>) {
  const schema = schemaBytes(fields)
  async function exchange(client: number, change?: Change) {
    const ticket = await admit()
    return new Promise<{ generation: string; revision: bigint; bytes: Uint8Array; writer: string }>(
      (resolve, reject) => {
        const ws = new WebSocket(ticket.url, ["better-apps-collaboration", "ticket." + ticket.ticket])
        ws.binaryType = "arraybuffer"
        let generation = "",
          receive: ReturnType<typeof receiver>
        const fail = (e: unknown) => {
          clearTimeout(timer)
          reject(e)
          ws.close()
        }
        const timer = setTimeout(() => fail(new DocumentError("unavailable")), 30000)
        function send(packet: Packet) {
          for (const frame of frames(packet, generation)) {
            ws.send(frame)
          }
        }
        ws.onclose = () => fail(new DocumentError("unavailable"))
        ws.onmessage = ({ data }) => {
          try {
            if (typeof data === "string") {
              const msg = z.object({ type: z.string(), generation: z.string().optional() }).parse(JSON.parse(data))
              if (msg.type !== "welcome" || !msg.generation) {
                return
              }
              generation = msg.generation
              receive = receiver(generation)
              if (change && change.generation !== generation) {
                throw new DocumentError("generation")
              }
              send({
                tag: tags.open,
                body: join(
                  Uint8Array.of(change ? 1 : 0),
                  num(schema.length, 2),
                  schema,
                  change ? id(change.writer) : new Uint8Array(16),
                  num(client),
                  counter(0n),
                  change ? Uint8Array.of(0) : new Uint8Array()
                )
              })
              return
            }
            const p = receive(new Uint8Array(data))
            if (!p) {
              return
            }
            if (p.tag === tags.fault) {
              if (p.body[1] === 9) {
                throw new DocumentError("unavailable")
              }
              throw new DocumentError(p.body[1] === 7 ? "conflict" : "denied")
            }
            if (p.tag === tags.base && change) {
              send({ tag: tags.change, body: join(id(change.writer), counter(change.sequence), change.bytes) })
              return
            }
            if (p.tag !== (change ? tags.saved : tags.base)) {
              return
            }
            const revision = readCounter(p.body, change ? 24 : 1)
            resolve({
              generation,
              revision,
              writer: change?.writer ?? hex(p.body.slice(9, 25)),
              bytes: p.body.slice(33)
            })
            clearTimeout(timer)
            ws.close()
          } catch (e) {
            fail(e)
          }
        }
      }
    )
  }
  return {
    async read() {
      const { generation, revision, bytes } = await exchange(0)
      return { generation, revision, bytes }
    },
    async prepare(run: (fields: Fields<S>) => void): Promise<Change | null> {
      const doc = new Y.Doc()
      try {
        const { generation, writer, bytes } = await exchange(doc.clientID)
        applyCommitted(doc, bytes, {})
        let change: Change | null = null
        doc.on("update", (delta: Uint8Array) => {
          change = { generation, writer, clientId: doc.clientID, sequence: 1n, bytes: delta.slice() }
        })
        mutate(doc, fields, {}, run)
        return change
      } finally {
        doc.destroy()
      }
    },
    async commit(change: Change) {
      if (change.sequence !== 1n) {
        throw new DocumentError("invalid")
      }
      const { generation, revision } = await exchange(change.clientId, change)
      return { generation, revision }
    }
  }
}
