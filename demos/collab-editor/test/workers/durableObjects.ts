// Durable Objects in memory. Each one has a SQLite database of its own, holds WebSockets, and can sleep while they stay
// connected, which drops everything it only had in memory. The next thing that reaches it wakes it.
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { SocketEnd, type WebSocketRequestResponsePair } from "./sockets"

/** What a class gets when it extends `DurableObject`. */
export class DurableObject {
  protected readonly ctx: DurableState
  protected readonly env: unknown

  constructor(ctx: DurableState, env: unknown) {
    this.ctx = ctx
    this.env = env
  }
}

interface Handlers {
  fetch(request: Request): Promise<Response>
  webSocketMessage(socket: SocketEnd, message: string | ArrayBuffer): unknown
  webSocketClose(socket: SocketEnd, code: number, reason: string, wasClean: boolean): unknown
  alarm(): unknown
}

type RoomClass = new (ctx: never, env: never) => object

class DurableStorage {
  #sqlite = new DatabaseSync(":memory:")
  readonly #values = new Map<string, unknown>()
  #alarm: { at: number; timer: ReturnType<typeof setTimeout> } | null = null
  readonly #wake: () => void

  constructor(wake: () => void) {
    this.#wake = wake
  }

  readonly sql = {
    exec: (query: string, ...values: SQLInputValue[]): Record<string, unknown>[] =>
      this.#sqlite
        .prepare(query)
        .all(...values)
        .map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([name, value]) => [
              name,
              value instanceof Uint8Array ? value.slice().buffer : value
            ])
          )
        )
  }

  readonly kv = {
    list: () => [...this.#values].map(([key, value]): [string, unknown] => [key, structuredClone(value)]),
    get: (key: string) => structuredClone(this.#values.get(key)),
    put: (key: string, value: unknown) => void this.#values.set(key, structuredClone(value)),
    delete: (key: string) => this.#values.delete(key)
  }

  transactionSync(work: () => void): void {
    this.#sqlite.exec("BEGIN")
    try {
      work()
      this.#sqlite.exec("COMMIT")
    } catch (error) {
      this.#sqlite.exec("ROLLBACK")
      throw error
    }
  }

  get = async (key: string) => this.kv.get(key)
  put = async (key: string, value: unknown) => this.kv.put(key, value)
  delete = async (key: string) => this.kv.delete(key)

  async deleteAll(): Promise<void> {
    this.#values.clear()
    this.#sqlite = new DatabaseSync(":memory:")
  }

  getAlarm = async () => this.#alarm?.at ?? null

  async setAlarm(at: number | Date): Promise<void> {
    clearTimeout(this.#alarm?.timer)
    const timer = setTimeout(
      () => {
        this.#alarm = null
        this.#wake()
      },
      Math.max(0, Number(at) - Date.now())
    )
    this.#alarm = { at: Number(at), timer }
  }

  async deleteAlarm(): Promise<void> {
    clearTimeout(this.#alarm?.timer)
    this.#alarm = null
  }
}

/** What a Durable Object reaches the outside with. */
class DurableState {
  readonly id: { name: string; toString(): string }
  readonly storage: DurableStorage
  readonly #object: StoredObject

  constructor(object: StoredObject) {
    this.#object = object
    this.id = { name: object.name, toString: () => object.name }
    this.storage = object.storage
  }

  acceptWebSocket(socket: SocketEnd, tags: string[] = []): void {
    this.#object.hold(socket, tags)
  }

  getWebSockets(tag?: string): SocketEnd[] {
    return [...this.#object.sockets].flatMap(([socket, tags]) =>
      tag === undefined || tags.includes(tag) ? socket : []
    )
  }

  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void {
    this.#object.autoResponse = pair
  }

  getWebSocketAutoResponseTimestamp(socket: SocketEnd): Date | null {
    return this.#object.pingedAt.get(socket) ?? null
  }

  /** Holds back everything else until `work` is done. */
  blockConcurrencyWhile<Result>(work: () => Promise<Result>): Promise<Result> {
    const done = work()
    this.#object.isReady = done.then(() => undefined)
    return done
  }
}

/** One Durable Object: what it keeps, and the instance of its class while it's awake. */
class StoredObject {
  readonly name: string
  readonly storage: DurableStorage
  readonly sockets = new Map<SocketEnd, string[]>()
  readonly pingedAt = new WeakMap<SocketEnd, Date>()
  autoResponse: WebSocketRequestResponsePair | null = null
  isReady: Promise<void> = Promise.resolve()
  readonly #Class: RoomClass
  readonly #env: object
  #instance: Handlers | null = null
  #queue: Promise<unknown> = Promise.resolve()

  constructor(name: string, Class: RoomClass, env: object) {
    this.name = name
    this.#Class = Class
    this.#env = env
    this.storage = new DurableStorage(() => void this.run((instance) => instance.alarm()))
  }

  /** Starts something in the object, after everything before it has started. */
  run<Result>(work: (instance: Handlers) => Result | Promise<Result>): Promise<Result> {
    const started = this.#queue.then(async () => {
      await this.isReady
      this.#instance ??= new this.#Class(new DurableState(this) as never, this.#env as never) as Handlers
      return { result: work(this.#instance) }
    })
    this.#queue = started.catch(() => undefined)
    return started.then(async ({ result }) => result)
  }

  hold(socket: SocketEnd, tags: string[]): void {
    this.sockets.set(socket, tags)
    socket.listen({
      message: (message) => {
        if (message === this.autoResponse?.request) {
          this.pingedAt.set(socket, new Date())
          socket.send(this.autoResponse.response)
        } else {
          void this.run((instance) => instance.webSocketMessage(socket, message))
        }
      },
      closed: ({ code, reason }) => {
        this.sockets.delete(socket)
        void this.run((instance) => instance.webSocketClose(socket, code, reason, code !== 1006))
      }
    })
  }

  sleep(): void {
    this.#instance = null
    this.isReady = Promise.resolve()
  }
}

/** Every Durable Object of one class, as an app finds them through its binding. */
export function createNamespace<Calls>(Class: RoomClass, env: object) {
  const objects = new Map<string, StoredObject>()
  const objectOf = (name: string) => {
    const found = objects.get(name) ?? new StoredObject(name, Class, env)
    objects.set(name, found)
    return found
  }
  /** Calls the object's methods with copies, the way calls to another machine do. */
  const stubOf = (name: string) =>
    new Proxy({} as Calls & { fetch(request: Request): Promise<Response> }, {
      get: (_, method: string) =>
        method === "then"
          ? undefined
          : async (...given: unknown[]) => {
              if (method === "fetch") {
                return objectOf(name).run((instance) => instance.fetch(given[0] as Request))
              }
              const copies = structuredClone(given)
              const answer = await objectOf(name).run((instance) =>
                (instance as unknown as Record<string, (...args: unknown[]) => unknown>)[method]?.(...copies)
              )
              return structuredClone(answer)
            }
    })
  return {
    idFromName: (name: string) => ({ toString: () => name }),
    idFromString(name: string) {
      if (!objects.has(name)) {
        throw new TypeError("Invalid Durable Object ID.")
      }
      return { toString: () => name }
    },
    get: (id: { toString(): string }) => stubOf(id.toString()),
    getByName: stubOf,
    /** Puts every object to sleep, with its connections open. */
    sleep(): void {
      for (const object of objects.values()) {
        object.sleep()
      }
    }
  }
}
