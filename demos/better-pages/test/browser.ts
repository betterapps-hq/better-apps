import { callAs } from "./serverFunctions"
// Someone's browser: its cookies, and what it asks the site.
import { answer, during, siteUrl } from "./site"
import { network } from "./workers/sockets"

export class Browser {
  readonly cookies: Map<string, string>

  constructor(cookies: ReadonlyMap<string, string> = new Map()) {
    this.cookies = new Map(cookies)
  }

  /** Drops what invite links left in this browser. */
  forgetLinks(): void {
    for (const name of this.cookies.keys()) {
      if (!name.includes("better-pages")) {
        this.cookies.delete(name)
      }
    }
  }

  readonly #request = (address: string | URL | Request, init?: RequestInit) => {
    const request = new Request(address instanceof Request ? address : new URL(address, siteUrl), init)
    if (this.cookies.size > 0) {
      request.headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "))
    }
    request.headers.set("origin", siteUrl)
    return request
  }

  fetch = async (address: string | URL | Request, init?: RequestInit): Promise<Response> => {
    init?.signal?.throwIfAborted()
    if (!network.isOnline) {
      throw new TypeError("Failed to fetch")
    }
    const response = await answer(this.#request(address, init))
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = "", ...rules] = cookie.split(/; */)
      const [name = "", ...value] = pair.split("=")
      if (rules.some((rule) => /^max-age=0$/i.test(rule))) {
        this.cookies.delete(name)
      } else {
        this.cookies.set(name, value.join("="))
      }
    }
    return response
  }

  /** Posts JSON, and gives back the answer's. */
  async post<Answer = unknown>(path: string, body: object = {}): Promise<Answer> {
    const response = await this.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    })
    if (!response.ok) {
      throw new Error(`${path} answered ${response.status}: ${await response.text()}`)
    }
    return (await response.json()) as Answer
  }

  /** Runs a server function's work as whoever this browser is signed in as. */
  run = async <Result>(work: () => Promise<Result>): Promise<Result> => {
    if (!network.isOnline) {
      throw new TypeError("Failed to fetch")
    }
    return during(this.#request("/_serverFn"), work)
  }

  /** Calls the app's server functions, such as `ada.ask(() => createPage())`. */
  ask = <Result>(call: () => Promise<Result>): Promise<Result> => callAs(this, call)
}
