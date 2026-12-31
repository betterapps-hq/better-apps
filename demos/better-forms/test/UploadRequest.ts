type Handler = ((event: ProgressEvent) => void) | null

/** Tells the handlers of an event, in both of the ways pages listen. */
function tell(target: EventTarget, type: string, amounts: ProgressEventInit = {}): void {
  const event = new ProgressEvent(type, amounts)
  const handler = (target as unknown as Record<string, Handler | undefined>)[`on${type}`]
  handler?.(event)
  target.dispatchEvent(event)
}

/** An `XMLHttpRequest` for sending files, which goes where `fetch` goes. */
export class UploadRequest extends EventTarget {
  status = 0
  responseText = ""
  withCredentials = false
  timeout = 0
  readonly upload = new EventTarget()
  #method = "GET"
  #address = ""
  #answered = new Headers()
  readonly #headers = new Headers()
  readonly #stop = new AbortController()

  open(method: string, address: string): void {
    this.#method = method
    this.#address = address
  }

  setRequestHeader(name: string, value: string): void {
    this.#headers.set(name, value)
  }

  getResponseHeader(name: string): string | null {
    return this.#answered.get(name)
  }

  getAllResponseHeaders(): string {
    return [...this.#answered].map(([name, value]) => `${name}: ${value}`).join("\r\n")
  }

  abort(): void {
    this.#stop.abort()
    tell(this, "abort")
  }

  send(body: BodyInit | null): void {
    void this.#send(body)
  }

  async #send(body: BodyInit | null): Promise<void> {
    tell(this.upload, "progress", { lengthComputable: true, loaded: 1, total: 2 })
    try {
      const init = { method: this.#method, headers: this.#headers, body, signal: this.#stop.signal }
      const response = await fetch(this.#address, init)
      this.status = response.status
      this.#answered = response.headers
      this.responseText = await response.text()
    } catch {
      tell(this, "error")
      return
    }
    if (!this.#stop.signal.aborted) {
      tell(this, "load")
    }
  }
}
