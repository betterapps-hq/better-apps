// A browser keeps some headers from its pages, cookies among them. The app's server sets and reads those, so requests and
// answers have all of their headers here.
const BrowserRequest = globalThis.Request

/** The browser's own answers, which its service worker takes. */
export const BrowserResponse = globalThis.Response

function allOf(own: Headers, given: HeadersInit | undefined): Headers {
  const all = new Headers(own)
  for (const [name, value] of new Headers(given)) {
    if (name === "set-cookie") {
      all.append(name, value)
    } else {
      all.set(name, value)
    }
  }
  return all
}

const isMadeBy = (kind: object, value: unknown) => Function.prototype[Symbol.hasInstance].call(kind, value)

class ServerRequest extends BrowserRequest {
  readonly #headers: Headers

  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init)
    this.#headers = allOf(super.headers, init?.headers ?? (input instanceof BrowserRequest ? input.headers : undefined))
  }

  override get headers() {
    return this.#headers
  }

  override clone() {
    // Node's types and a browser's differ here.
    return new ServerRequest(super.clone() as RequestInfo, { headers: this.#headers }) as never
  }

  static override [Symbol.hasInstance](value: unknown) {
    return isMadeBy(BrowserRequest, value)
  }
}

class ServerResponse extends BrowserResponse {
  readonly #headers: Headers

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init)
    this.#headers = allOf(super.headers, init?.headers)
  }

  override get headers() {
    return this.#headers
  }

  override clone() {
    const { body, status, statusText } = super.clone()
    return new ServerResponse(body, { status, statusText, headers: this.#headers })
  }

  static override json(data: unknown, init?: ResponseInit) {
    const headers = allOf(new Headers({ "content-type": "application/json" }), init?.headers)
    return new ServerResponse(JSON.stringify(data), { ...init, headers })
  }

  static override redirect(url: string | URL, status = 302) {
    return new ServerResponse(null, { status, headers: { location: String(url) } })
  }

  static override [Symbol.hasInstance](value: unknown) {
    return isMadeBy(BrowserResponse, value)
  }
}

Object.assign(globalThis, { Request: ServerRequest, Response: ServerResponse })
