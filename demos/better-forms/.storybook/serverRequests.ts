// A browser keeps cookies from its pages: a request loses the ones it's made with, and so does an answer. Here the server
// runs in the page, so requests and answers keep theirs.
const [PlainRequest, PlainResponse] = [globalThis.Request, globalThis.Response]

interface Copied {
  headers: Headers
  clone: () => Copied
}

function keep<Made extends Copied>(made: Made, given: HeadersInit | undefined): Made {
  const clone = made.clone.bind(made)
  const headers = new Headers(given)
  // The type of what's in it, when nobody said.
  made.headers.forEach((value, name) => {
    if (!headers.has(name)) {
      headers.set(name, value)
    }
  })
  Object.defineProperties(made, { headers: { value: headers }, clone: { value: () => keep(clone(), headers) } })
  return made
}

class ServerRequest extends PlainRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init)
    keep(this, init?.headers ?? (input instanceof PlainRequest ? input.headers : undefined))
  }
}

class ServerResponse extends PlainResponse {
  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init)
    keep(this, init?.headers)
  }

  static override json(data: unknown, init?: ResponseInit): Response {
    return keep(PlainResponse.json(data, init), init?.headers)
  }
}

Object.assign(globalThis, { Request: ServerRequest, Response: ServerResponse })

/** The same answer, as the page's own requests get it. */
export const toPage = ({ body, status, statusText, headers }: Response): Response =>
  new PlainResponse(body, { status, statusText, headers })
