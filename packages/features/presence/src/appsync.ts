import type { PageSocket, PageSocketConstructor } from "./local.js"

interface Grant {
  url: string
  token: string
  channel: string
  connect: Record<string, string>
  subscribe: Record<string, string>
}

/** AppSync delivers messages over a private subscription. Commands go to the app in send order. */
export class AppSyncSocket extends EventTarget implements PageSocket {
  readyState = 0
  bufferedAmount = 0
  readonly #socket: PageSocket
  readonly #command: (type: string, message?: string) => void
  constructor(address: string, encoded: string, Socket: PageSocketConstructor) {
    super()
    const grant: Grant = JSON.parse(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")))
    const endpoint = new URL(address)
    endpoint.protocol = ["https:", "wss:"].includes(endpoint.protocol) ? "https:" : "http:"
    const header = btoa(JSON.stringify(grant.connect)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
    const socket = (this.#socket = new Socket(grant.url, ["aws-appsync-event-ws", "header-" + header]))
    const id = crypto.randomUUID()
    let pending = Promise.resolve()
    this.#command = (type, message) => {
      const body = JSON.stringify({ type, message, token: grant.token })
      const size = new TextEncoder().encode(body).byteLength
      this.bufferedAmount += size
      pending = pending
        .then(async () => {
          if (type === "message" && this.readyState === 3) {
            return
          }
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
            redirect: "error",
            credentials: "omit",
            keepalive: type === "close",
            signal: AbortSignal.timeout(10000)
          })
          if (!response.ok) {
            throw new Error("The presence session ended.")
          }
        })
        .catch(() => this.close())
        .finally(() => {
          this.bufferedAmount -= size
          if (this.bufferedAmount === 0 && this.readyState === 1) {
            this.dispatchEvent(new Event("drain"))
          }
        })
    }
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "connection_init" })))
    socket.addEventListener("close", () => this.close())
    socket.addEventListener("error", () => this.close())
    socket.addEventListener("message", (event) => {
      try {
        const frame = JSON.parse((event as MessageEvent<string>).data)
        if (frame.type === "connection_ack") {
          socket.send(JSON.stringify({ type: "subscribe", id, channel: grant.channel, authorization: grant.subscribe }))
        } else if (frame.type === "subscribe_success" && frame.id === id && this.readyState === 0) {
          this.readyState = 1
          this.#command("open")
          this.dispatchEvent(new Event("open"))
        } else if (frame.type === "data" && frame.id === id && this.readyState === 1) {
          // AppSync can deliver a single encoded event or a batch.
          const events = Array.isArray(frame.event) ? frame.event : [frame.event]
          for (const item of events) {
            const data = JSON.parse(item)
            if (data.close) {
              this.close()
              return
            }
            this.dispatchEvent(new MessageEvent("message", { data: data.message }))
          }
        } else if (frame.type.endsWith("error")) {
          this.close()
        }
      } catch {
        this.close()
      }
    })
  }
  send(message: string) {
    if (this.readyState === 1) {
      this.#command("message", message)
    }
  }
  close() {
    if (this.readyState === 3) {
      return
    }
    if (this.readyState === 1) {
      this.#command("close")
    }
    this.readyState = 3
    this.#socket.close()
    this.dispatchEvent(new Event("close"))
  }
}
