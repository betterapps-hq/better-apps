import * as Y from "yjs"
import type { RecordHandle, Welcome } from "./client.js"
import { applyCommitted, mutate, roots, type Fields, type Value } from "./operations.js"
import { schemaBytes, type Schema } from "./schema.js"
import { counter, hex, join, maxDocument, num, readCounter, tags, type Packet } from "./wire.js"
export { text, richText, array, map } from "./schema.js"
export type {
  Attributes,
  Fields,
  TextEdit,
  Value,
  XmlChildren,
  XmlInput,
  XmlChild,
  DocumentRules,
  Roots
} from "./operations.js"
export type Saved = { generation: string; revision: bigint }
export type Outcome =
  | { kind: "none" }
  | { kind: "rejected" | "unresolved"; sequence: bigint }
  | { kind: "committed"; sequence: bigint; saved: Saved }
const faults = [
  "local",
  "denied",
  "deleted",
  "generation",
  "schema",
  "invalid",
  "limit",
  "conflict",
  "expired",
  "unavailable",
  "repair"
] as const
export type Problem = (typeof faults)[number]
export type Status = {
  state: "loading" | "saving" | "saved" | "offline" | "blocked"
  canRead: boolean
  canEdit: boolean
  confirmed: Saved | null
  pending: number
  outcome: Outcome
  problem: Problem | null
  recoveryAvailable: boolean
}
export class DocumentError extends Error {
  constructor(
    readonly problem: Problem,
    readonly outcome: Outcome = { kind: "none" }
  ) {
    super("Document operation failed (" + problem + ").")
  }
}
type Read<T> = { state: "loading" | "missing" } | { state: "present"; value: T }
type View = { text: string; richText: Uint8Array; map: Readonly<Record<string, Value>>; array: readonly Value[] }
type MapName<S extends Schema> = { [P in keyof S]: S[P] extends "map" ? P : never }[keyof S] & string
export type DocumentHandle<S extends Schema> = {
  ready(): Promise<Saved>
  status(): Status
  /** Bind a fresh application-owned Y.Doc to this record. Returns a function that detaches it. */
  bind(doc: Y.Doc): () => void
  snapshot(): Uint8Array
  recoverySnapshot(): Uint8Array | null
  read<K extends keyof S & string>(key: K): Read<View[S[K]]>
  entry(key: MapName<S>, entry: string): Read<Value>
  subscribe(listener: () => void, watch?: { field: keyof S & string; path?: readonly (string | number)[] }): () => void
  transact(run: (fields: Fields<S>) => void, options?: { group?: string }): void
  endGroup(): void
  undo(): boolean
  redo(): boolean
  flush(): Promise<Saved>
  discardPending(): Promise<Saved>
}
type Batch = { sequence: bigint; bytes: Uint8Array; sent: boolean; mergeable: boolean }
type Wait = { resolve: (value: Saved) => void; reject: (error: DocumentError) => void; target?: bigint }
const handles = new WeakMap<object, unknown>()
export function documentOf<S extends Schema>(record: [S] extends [never] ? never : RecordHandle<S>): DocumentHandle<S> {
  const found = handles.get(record)
  if (found) {
    return found as DocumentHandle<S>
  }
  const handle = createDocument<S>(record)
  handles.set(record, handle)
  return handle
}
function createDocument<S extends Schema>(room: RecordHandle<S>): DocumentHandle<S> {
  const fields = room.schema,
    encoded = schemaBytes(fields)
  const origin = {},
    mirror = {},
    remote = {}
  let working = new Y.Doc(),
    undo: Y.UndoManager
  const queue: Batch[] = []
  const listeners = new Map<() => void, { field: string; path?: readonly (string | number)[] } | undefined>()
  const waiters = new Set<Wait>()
  let status: Status = {
    state: "loading",
    confirmed: null,
    canRead: false,
    canEdit: false,
    pending: 0,
    recoveryAvailable: false,
    problem: null,
    outcome: { kind: "none" }
  }
  let principal: Welcome | undefined,
    writer: Uint8Array = new Uint8Array(16),
    next = 1n
  let inFlight = false,
    installed = false,
    online = false,
    closed = false,
    busy = false,
    repaired = false,
    blocked = false,
    retired = false,
    discard = false
  let captured: Uint8Array | undefined,
    recovery: Uint8Array | null = null
  let group: string | undefined,
    deadline: ReturnType<typeof setTimeout> | undefined,
    authorization: ReturnType<typeof setTimeout> | undefined
  let transfer = 0,
    pendingBytes = 0
  type Watch = { field: string; path?: readonly (string | number)[] }
  type ChangeSet = Map<string, (path: NonNullable<Watch["path"]>) => boolean>
  function notify(changes?: ChangeSet) {
    for (const [fn, watch] of listeners) {
      if (!watch || changes === all || changes?.get(watch.field)?.(watch.path ?? [])) {
        fn()
      }
    }
  }
  function set(patch: Partial<Status>, changes?: ChangeSet) {
    status = Object.freeze({ ...status, ...patch, pending: queue.length, recoveryAvailable: recovery !== null })
    notify(changes)
  }
  const all: ChangeSet = new Map()
  let changed: ChangeSet = new Map()
  function setup() {
    const scope = roots(working, fields)
    undo = new Y.UndoManager(scope, { trackedOrigins: new Set([origin]), captureTimeout: Infinity })
    for (const [i, key] of Object.keys(fields).entries()) {
      scope[i]!.observeDeep((events) => {
        // Materialize paths during the transaction. Yjs events expire after observation.
        const affected = events.map((event) => {
          const prefix = event.path
          const keys = event.target instanceof Y.Map ? new Set(event.changes.keys.keys()) : undefined
          // Reading a Y.Text event delta can delete redundant marks in a second,
          // uncommitted transaction. Invalidate the affected text node as one unit.
          const first = keys || event.target instanceof Y.Text ? 0 : (event.changes.delta[0]?.retain ?? 0)
          return (path: NonNullable<Watch["path"]>) => {
            for (let offset = 0; offset < Math.min(prefix.length, path.length); offset++) {
              if (prefix[offset] !== path[offset]) {
                return false
              }
            }
            const part = path[prefix.length]
            if (part === undefined) {
              return true
            }
            if (keys) {
              return typeof part === "string" && keys.has(part)
            }
            return typeof part !== "number" || part >= first
          }
        })
        changed.set(key, (path) => affected.some((matches) => matches(path)))
      })
    }
    working.on("update", (bytes: Uint8Array, from: unknown) => {
      if (from === origin || from === undo || from === mirror) {
        captured = bytes.slice()
      }
    })
  }
  setup()
  function replace() {
    undo.destroy()
    working.destroy()
    working = new Y.Doc()
    setup()
    group = undefined
    writer = new Uint8Array(16)
    next = 1n
    installed = false
  }
  function settle(saved: Saved, sequence?: bigint) {
    for (const waiter of waiters) {
      if (waiter.target === undefined ? sequence === undefined : sequence !== undefined && waiter.target <= sequence) {
        waiter.resolve(saved)
        waiters.delete(waiter)
      }
    }
  }
  function reject(problem: Problem, outcome = status.outcome) {
    for (const waiter of waiters) {
      waiter.reject(new DocumentError(problem, outcome))
    }
    waiters.clear()
  }
  function wait(target?: bigint) {
    return new Promise<Saved>((resolve, reject) => {
      waiters.add(target === undefined ? { resolve, reject } : { resolve, reject, target })
    })
  }
  function send(tag: number, body: Uint8Array) {
    clearTimeout(deadline)
    deadline = setTimeout(() => room.reconnect(), tag === tags.change && body.length <= 65536 ? 2500 : 30000)
    room.send({ tag, body })
  }
  function open(fresh: boolean, readOnly = false) {
    send(
      tags.open,
      join(
        Uint8Array.of(fresh ? 0 : 1),
        num(encoded.length, 2),
        encoded,
        fresh ? new Uint8Array(16) : writer,
        num(readOnly ? 0 : working.clientID),
        counter(fresh ? 0n : status.confirmed!.revision),
        fresh ? new Uint8Array() : Y.encodeStateVector(working)
      )
    )
  }
  function pendingState() {
    return queue.length ? "saving" : "saved"
  }
  function pump() {
    const head = queue[0]
    if (!online || inFlight || blocked || !head || !status.canEdit) {
      return
    }
    inFlight = true
    head.sent = true
    send(tags.change, join(writer, counter(head.sequence), head.bytes))
  }
  function close(problem: Problem = "denied") {
    if (closed) {
      return
    }
    closed = true
    transfer++
    clearTimeout(deadline)
    clearTimeout(authorization)
    const outcome: Outcome = queue[0]?.sent ? { kind: "unresolved", sequence: queue[0].sequence } : status.outcome
    reject(problem, outcome)
    undo.destroy()
    working.destroy()
    queue.length = 0
    recovery = null
    installed = false
    set({ state: "blocked", canRead: false, canEdit: false, confirmed: null, problem, outcome }, all)
    listeners.clear()
  }
  function block(problem: Problem) {
    clearTimeout(deadline)
    if (blocked || closed) {
      return
    }
    blocked = true
    inFlight = false
    online = false
    const head = queue[0]
    const outcome: Outcome = head?.sent ? { kind: "unresolved", sequence: head.sequence } : { kind: "none" }
    if (status.canRead && installed) {
      recovery = Y.encodeStateAsUpdate(working)
    }
    installed = false
    reject(problem, outcome)
    set({ state: "blocked", canEdit: false, confirmed: null, problem, outcome }, all)
    room.reconnect()
  }
  function start(w: Welcome) {
    if (closed) {
      return
    }
    if (principal && principal.generation !== w.generation) {
      close("generation")
      return
    }
    if (hex(encoded) !== hex(Uint8Array.from(w.schema))) {
      close("schema")
      return
    }
    principal = w
    clearTimeout(authorization)
    authorization = setTimeout(() => {
      set({ canRead: false, canEdit: false }, all)
    }, w.ttl)
    if (w.canEdit && installed && !writer.some(Boolean) && !blocked) {
      // A writer reservation belongs to one uninterrupted grant. Keep the live
      // document and its binding, but start the next grant under an unused ID.
      let client: number
      do {
        client = crypto.getRandomValues(new Uint32Array(1))[0]!
      } while (!client || working.store.clients.has(client) || client === working.clientID)
      working.clientID = client
      if (bound?.source === working) {
        bound.doc.clientID = client
      }
      next = 1n
      open(true)
      return
    }
    if (!w.canEdit && writer.some(Boolean) && !blocked) {
      if (!queue.length) {
        set({ canEdit: false })
        open(true, true)
        return
      }
      block("denied")
      return
    }
    if (blocked && !discard) {
      if (retired || !writer.some(Boolean)) {
        retired = true
        replace()
        open(true, true)
        return
      }
      const version = ++transfer
      const head = queue[0]
      const uncertain = head?.sent ? head : undefined
      const digest = uncertain
        ? crypto.subtle.digest("SHA-256", uncertain.bytes.slice()).then((buffer) => new Uint8Array(buffer))
        : Promise.resolve(new Uint8Array(32))
      void digest.then((hash) => {
        if (transfer === version) {
          send(tags.retire, join(writer, counter(uncertain?.sequence ?? 0n), hash))
        }
      })
      return
    }
    open(!installed, !w.canEdit)
  }
  function inbound({ tag, body }: Packet) {
    if (closed || !principal) {
      return
    }
    const generation = principal.generation
    if (tag === tags.fault) {
      const problem = faults[body[1]!] ?? "invalid"
      if (problem === "unavailable" || (problem === "repair" && !repaired)) {
        repaired = problem === "repair"
        room.reconnect()
        return
      }
      if (problem === "conflict" && !installed && !blocked) {
        replace()
        room.reconnect()
        return
      }
      if (problem === "deleted" || problem === "generation" || problem === "schema" || blocked) {
        close(problem)
        return
      }
      block(problem)
      return
    }
    if (tag === tags.retired && blocked) {
      if (body.length !== 33 || hex(body.subarray(0, 16)) !== hex(writer)) {
        throw new Error("Unexpected retirement.")
      }
      clearTimeout(deadline)
      retired = true
      const sequence = readCounter(body, 16)
      let outcome = status.outcome
      if (sequence) {
        if (sequence !== queue[0]?.sequence) {
          throw new Error("Unexpected retirement sequence.")
        }
        if (body[24] === 1) {
          outcome = { kind: "committed", sequence, saved: { generation, revision: readCounter(body, 25) } }
          pendingBytes -= queue.shift()!.bytes.length
        } else {
          outcome = { kind: body[24] === 2 ? "rejected" : "unresolved", sequence }
        }
      }
      replace()
      set({ outcome })
      open(true, true)
      return
    }
    if (tag === tags.base) {
      clearTimeout(deadline)
      const mode = body[0]!,
        revision = readCounter(body, 1)
      if (mode > 2 || (!installed && mode !== 0) || body.length < 33 || (mode === 2 && body.length !== 33)) {
        throw new Error("Invalid document baseline.")
      }
      if (mode !== 2) {
        applyCommitted(working, body.subarray(33), remote)
      }
      writer = body.slice(9, 25)
      if (discard) {
        discard = false
        blocked = false
        recovery = null
        queue.length = 0
        pendingBytes = 0
        retired = false
      }
      const confirmed = { generation, revision }
      online = true
      installed = true
      set(
        {
          state: blocked ? "blocked" : pendingState(),
          confirmed,
          canRead: true,
          canEdit: !blocked && principal.canEdit && writer.some(Boolean),
          problem: blocked ? status.problem : null
        },
        all
      )
      settle(confirmed)
      pump()
      return
    }
    if (!status.confirmed || !installed) {
      throw new Error("Missing document baseline.")
    }
    const rev = readCounter(body, tag === tags.saved ? 24 : 0)
    const current = status.confirmed.revision
    if (rev > current + 1n || (tag === tags.head && rev > current)) {
      room.reconnect()
      return
    }
    if (tag === tags.head) {
      return
    }
    if (tag === tags.applied) {
      if (rev <= current) {
        return
      }
      changed = new Map()
      applyCommitted(working, body.subarray(8), remote)
      set({ confirmed: { generation, revision: rev } }, changed)
      return
    }
    if (tag !== tags.saved || body.length !== 32 || hex(body.subarray(0, 16)) !== hex(writer)) {
      throw new Error("Unexpected document reply.")
    }
    const sequence = readCounter(body, 16)
    if (sequence < (queue[0]?.sequence ?? next)) {
      return
    }
    if (queue[0]?.sequence !== sequence) {
      room.reconnect()
      return
    }
    clearTimeout(deadline)
    inFlight = false
    repaired = false
    pendingBytes -= queue.shift()!.bytes.length
    const saved = { generation, revision: rev }
    set({
      confirmed: rev > current ? saved : status.confirmed,
      state: queue.length ? "saving" : "saved",
      outcome: { kind: "committed", sequence, saved }
    })
    settle(saved, sequence)
    pump()
  }

  function perform(work: () => void, fromBinding = false) {
    if (!installed || !status.canEdit || blocked || busy) {
      throw new DocumentError("denied")
    }
    if (queue.length >= 256 || pendingBytes >= maxDocument) {
      throw new DocumentError("limit")
    }
    busy = true
    captured = undefined
    changed = new Map()
    try {
      work()
      const update: Uint8Array | undefined = takeUpdate()
      if (update) {
        if (update.length + pendingBytes > maxDocument) {
          throw new DocumentError("limit")
        }
        // An editor can generate several transactions per round trip. Merge only unsent
        // editor changes. Retries must keep the exact bytes of the original sequence.
        const tail = queue.at(-1)
        if (fromBinding && tail?.mergeable && !tail.sent && tail.bytes.length + update.length <= 65536) {
          const merged = Y.mergeUpdates([tail.bytes, update])
          pendingBytes += merged.length - tail.bytes.length
          tail.bytes = merged
        } else {
          queue.push({ sequence: next++, bytes: update, sent: false, mergeable: fromBinding })
          pendingBytes += update.length
        }
        set({ state: online ? "saving" : "offline" }, changed)
        pump()
      }
      return !!update
    } catch (e) {
      block("local")
      throw e
    } finally {
      busy = false
    }
  }
  function takeUpdate() {
    return captured
  }
  function endGroup() {
    group = undefined
    undo.stopCapturing()
  }
  function readable() {
    if (closed || (installed && !status.canRead)) {
      throw new DocumentError("denied")
    }
    return installed
  }
  let bound: { source: Y.Doc; doc: Y.Doc } | undefined
  const result: DocumentHandle<S> = {
    status: () => status,
    bind(doc) {
      if (!readable() || doc.store.clients.size || doc === working || bound?.source === working) {
        throw new DocumentError("invalid")
      }
      const source = working
      bound = { source, doc }
      // Keep the agreed writer ID on the application document. Applying an update under the
      // same ID to another Y.Doc makes Yjs rotate its client ID, so restore it before resume.
      const incoming = {}
      applyCommitted(doc, Y.encodeStateAsUpdate(source), incoming)
      doc.clientID = source.clientID
      const forward = (bytes: Uint8Array, from: unknown) => {
        if (from !== incoming && installed && source === working && status.canEdit) {
          try {
            perform(() => {
              const writerId = source.clientID
              source.clientID = 0
              try {
                applyCommitted(source, bytes, mirror)
              } finally {
                source.clientID = writerId
              }
            }, true)
          } catch {
            if (!blocked) {
              block("local")
            }
          }
        }
      }
      const receive = (bytes: Uint8Array, from: unknown) => {
        if (from !== mirror) {
          doc.clientID = 0
          try {
            applyCommitted(doc, bytes, incoming)
          } finally {
            doc.clientID = source.clientID
          }
        }
      }
      doc.on("update", forward)
      source.on("update", receive)
      return () => {
        if (bound?.doc === doc) {
          bound = undefined
        }
        doc.off("update", forward)
        source.off("update", receive)
      }
    },
    ready() {
      // A rejected write can leave the authoritative document readable after retirement.
      if (online && status.canRead && status.confirmed) {
        return Promise.resolve(status.confirmed)
      }
      if (closed || blocked) {
        return Promise.reject(new DocumentError(status.problem ?? "denied", status.outcome))
      }
      return wait()
    },
    flush() {
      if (closed || blocked) {
        return Promise.reject(new DocumentError(status.problem ?? "denied", status.outcome))
      }
      const tail = queue.at(-1)
      if (!tail) {
        return result.ready()
      }
      tail.mergeable = false
      return wait(tail.sequence)
    },
    snapshot() {
      if (!readable()) {
        throw new DocumentError("unavailable")
      }
      return Y.encodeStateAsUpdate(working)
    },
    recoverySnapshot() {
      return status.canRead ? (recovery?.slice() ?? null) : null
    },
    read<K extends keyof S & string>(key: K): Read<View[S[K]]> {
      if (!readable()) {
        return { state: "loading" }
      }
      const kind = fields[key]
      let value: unknown
      switch (kind) {
        case "richText":
          value = result.snapshot()
          break
        case "map":
          value = working.getMap(key).toJSON()
          break
        case "array":
          value = working.getArray(key).toArray()
          break
        case "text":
          value = working.getText(key).toString()
          break
        default:
          throw new DocumentError("schema")
      }
      return { state: "present", value: structuredClone(value) as View[S[K]] }
    },
    entry(key, name) {
      if (!readable()) {
        return { state: "loading" }
      }
      if (fields[key] !== "map") {
        throw new DocumentError("schema")
      }
      const map = working.getMap<Value>(key)
      return map.has(name) ? { state: "present", value: structuredClone(map.get(name)!) } : { state: "missing" }
    },
    subscribe(listener, watch) {
      listeners.set(listener, watch)
      return () => {
        listeners.delete(listener)
      }
    },
    transact(fn, options) {
      perform(() => {
        const label = options?.group
        if (!label || label !== group) {
          endGroup()
        }
        group = label
        mutate(working, fields, origin, fn)
        if (!label) {
          endGroup()
        }
      })
    },
    undo() {
      return perform(() => {
        endGroup()
        undo.undo()
      })
    },
    redo() {
      return perform(() => {
        endGroup()
        undo.redo()
      })
    },
    endGroup,
    discardPending() {
      if (!blocked || !retired || closed) {
        return Promise.reject(new DocumentError("unavailable"))
      }
      discard = true
      replace()
      room.reconnect()
      return wait()
    }
  }
  room.attach({
    start,
    message: inbound,
    close: () => close(),
    pending: () => !closed && (queue.length > 0 || blocked),
    offline() {
      transfer++
      clearTimeout(deadline)
      online = false
      inFlight = false
      if (!closed && !blocked) {
        set({ state: "offline" })
      }
    }
  })
  return result
}
