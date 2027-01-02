// WebSockets in memory, the browser's and the ones a Durable Object holds. The two ends of one hand messages across in
// order, each a moment later, and an end keeps what it's sent until someone listens.
type Message = string | ArrayBuffer

interface Ended {
  code: number
  reason: string
}

/** What a Durable Object does with what reaches its end. */
interface SocketOwner {
  message(message: Message): void
  closed(ended: Ended): void
}

const copyOf = (message: Message | ArrayBufferView): Message => {
  if (typeof message === "string") {
    return message
  }
  const bytes = ArrayBuffer.isView(message)
    ? new Uint8Array(message.buffer, message.byteOffset, message.byteLength)
    : new Uint8Array(message)
  return bytes.slice().buffer as ArrayBuffer
}

export class SocketEnd extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  // What Workers call them.
  static readonly READY_STATE_CONNECTING = 0
  static readonly READY_STATE_OPEN = 1
  static readonly READY_STATE_CLOSING = 2
  static readonly READY_STATE_CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  set onmessage(handler: (event: MessageEvent) => void) {
    this.addEventListener("message", handler as EventListener)
  }
  set onclose(handler: () => void) {
    this.addEventListener("close", handler)
  }
  binaryType = "arraybuffer"
  readyState: number = SocketEnd.CONNECTING
  #other: SocketEnd | null = null
  #owner: SocketOwner | null = null
  #isListening = false
  #waiting: ((end: SocketEnd) => void)[] = []
  #attachment: unknown = null

  /** Joins two ends. */
  static join(one: SocketEnd, other: SocketEnd): void {
    one.#other = other
    other.#other = one
  }

  /** Takes the place of another end, with what it was sent so far. */
  replace(end: SocketEnd): void {
    if (end.#other) {
      SocketEnd.join(this, end.#other)
    }
    this.#waiting = end.#waiting
  }

  /** Starts taking what comes in, what came in before too. */
  listen(owner: SocketOwner | null = null): void {
    this.readyState = SocketEnd.OPEN
    this.#owner = owner
    this.#isListening = true
    for (const take of this.#waiting.splice(0)) {
      take(this)
    }
  }

  /** Does something to the other end a moment from now, if there still is one by then. */
  #reach(work: (other: SocketEnd) => void): void {
    queueMicrotask(() => {
      const other = this.#other
      if (!other) {
        return
      }
      if (other.#isListening) {
        work(other)
      } else {
        other.#waiting.push(work)
      }
    })
  }

  send(message: Message | ArrayBufferView): void {
    if (this.readyState !== SocketEnd.OPEN) {
      throw new Error("Can't call WebSocket send() after close().")
    }
    const copy = copyOf(message)
    this.#reach((other) => {
      if (other.readyState !== SocketEnd.OPEN) {
        return
      }
      if (other.#owner) {
        other.#owner.message(copy)
      } else {
        other.dispatchEvent(new MessageEvent("message", { data: copy }))
      }
    })
  }

  close(code = 1005, reason = ""): void {
    if (this.readyState < SocketEnd.CLOSING) {
      this.readyState = SocketEnd.CLOSING
      this.#reach((other) => {
        other.end({ code, reason })
        this.end({ code, reason })
      })
    }
  }

  /** The connection is over, and whoever holds this end hears it. */
  end(ended: Ended): void {
    if (this.readyState === SocketEnd.CLOSED) {
      return
    }
    this.readyState = SocketEnd.CLOSED
    if (this.#owner) {
      this.#owner.closed(ended)
    } else {
      this.dispatchEvent(Object.assign(new Event("close"), { ...ended, wasClean: ended.code !== 1006 }))
    }
  }

  /** The connection is gone, and only the other end hears it. */
  lose(): void {
    const other = this.#other
    this.#other = null
    if (other) {
      other.#other = null
      other.end({ code: 1006, reason: "" })
    }
  }

  serializeAttachment(value: unknown): void {
    this.#attachment = structuredClone(value)
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.#attachment)
  }
}

export class WebSocketPair {
  readonly 0 = new SocketEnd()
  readonly 1 = new SocketEnd()

  constructor() {
    SocketEnd.join(this[0], this[1])
  }
}

export class WebSocketRequestResponsePair {
  readonly request: string
  readonly response: string

  constructor(request: string, response: string) {
    this.request = request
    this.response = response
  }
}

/** `Response`, which Workers also give one end of a WebSocket. Node refuses to make that one. */
export const SocketResponse = new Proxy(Response, {
  construct(
    NodeResponse,
    [body, init]: [BodyInit | null, (ResponseInit & { webSocket?: SocketEnd }) | undefined],
    newTarget
  ) {
    if (init?.status !== 101) {
      return Reflect.construct(NodeResponse, [body, init], newTarget) as Response
    }
    const { webSocket, headers } = init
    const answer = new NodeResponse(null, headers ? { headers } : {})
    Object.defineProperty(answer, "status", { value: 101 })
    return Object.assign(answer, { webSocket })
  }
})

/** The connections that browsers have open. */
const connected = new Set<SocketEnd>()

let isOnline = true

/** The network between the browsers and the site. */
export const network = {
  get isOnline() {
    return isOnline
  },
  /** Nothing gets across any more. The site hears that its connections closed, and the browsers don't. */
  pullTheCable(): void {
    isOnline = false
    for (const socket of connected) {
      socket.lose()
    }
    connected.clear()
  },
  putTheCableBack(): void {
    isOnline = true
  },
  /** Every connection closes, and both sides hear it, as when the site is updated. */
  closeConnections(): void {
    for (const socket of connected) {
      socket.lose()
      socket.end({ code: 1006, reason: "" })
    }
  }
}

/** A browser's `WebSocket`. `connect` answers its request the way the site does. */
export function createWebSocket(
  connect: (request: Request) => Promise<Response>
): new (url: string | URL, protocols?: string | string[]) => SocketEnd {
  return class WebSocket extends SocketEnd {
    readonly url: string
    protocol = ""

    constructor(url: string | URL, protocols: string | string[] = []) {
      super()
      this.url = String(url)
      void this.#connect([protocols].flat())
    }

    async #connect(protocols: string[]): Promise<void> {
      const headers = new Headers({ upgrade: "websocket", origin: "https://pages.localhost" })
      if (protocols.length > 0) {
        headers.set("sec-websocket-protocol", protocols.join(", "))
      }
      const answer = isOnline ? await connect(new Request(this.url.replace(/^ws/, "http"), { headers })) : null
      // Workers' own type for it knows nothing of this one.
      const end = answer?.webSocket as unknown as SocketEnd | null
      if (this.readyState !== SocketEnd.CONNECTING) {
        // It was closed before it opened.
        end?.lose()
        return
      }
      if (!answer || !end || !isOnline) {
        this.dispatchEvent(new Event("error"))
        this.end({ code: 1006, reason: "" })
        return
      }
      this.protocol = answer.headers.get("sec-websocket-protocol") ?? ""
      this.replace(end)
      connected.add(this)
      this.addEventListener("close", () => connected.delete(this))
      this.readyState = SocketEnd.OPEN
      this.dispatchEvent(new Event("open"))
      this.listen()
    }

    override close(code?: number, reason?: string): void {
      if (this.readyState === SocketEnd.CONNECTING) {
        this.end({ code: 1006, reason: "" })
      } else {
        super.close(code, reason)
      }
    }
  }
}
