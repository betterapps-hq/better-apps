// People's browsers, and what they send to the app's server. Nothing here depends on where it runs: whatever starts the
// app connects it, and says who's signed in.
import { demoPassword } from "../src/demo-users"

/** Where the app is, as `vitest.config.ts` sets it. */
export const site = new URL("https://better-invoices.localhost")

export type Person = "ada" | "grace" | "alan"

type Server = (request: Request) => Promise<Response>

let server: Server = async (request) => {
  throw new Error(`Nothing answers ${request.url}, since the app hasn't started.`)
}

/** Says what answers people's requests. */
export function connect(started: Server): void {
  server = started
}

const underway = new Set<Promise<unknown>>()

/** Keeps track of something a page has asked for, which can go on after the page is gone. */
export async function track<T>(work: Promise<T>): Promise<T> {
  underway.add(work)
  try {
    return await work
  } finally {
    underway.delete(work)
  }
}

/** Whether something that a page has asked for is still going on. */
export const isUnderway = () => underway.size > 0

/** Waits for everything that pages have asked for, and what that led to. */
export async function settle(): Promise<void> {
  while (isUnderway()) {
    await Promise.allSettled(underway)
  }
}

interface Cookie {
  name: string
  value: string
  /** The host that set it, or the domain it's for. */
  domain: string
  /** Whether hosts under its domain get it too. */
  isShared: boolean
}

function parseCookie(line: string, host: string): Cookie & { isGone: boolean } {
  const [pair = "", ...attributes] = line.split(";").map((part) => part.trim())
  const named = new Map(
    attributes.map((attribute) => {
      const [name = "", value = ""] = attribute.split("=")
      return [name.toLowerCase(), value]
    })
  )
  const domain = named.get("domain")?.replace(/^\./, "")
  return {
    name: pair.slice(0, pair.indexOf("=")),
    value: pair.slice(pair.indexOf("=") + 1),
    domain: domain ?? host,
    isShared: domain !== undefined,
    isGone: named.get("max-age") === "0"
  }
}

/** What a browser sends, and the country that Cloudflare says it's from. */
type Sent = RequestInit & { cf?: { country: string } }

/** Someone's browser, with the cookies it was given. */
export class Visitor {
  readonly #cookies = new Map<string, Cookie>()

  constructor(cookies: readonly Cookie[] = []) {
    for (const cookie of cookies) {
      this.#cookies.set(cookie.name, cookie)
    }
  }

  /** The same cookies in another browser, so what happens there stays there. */
  copy(): Visitor {
    return new Visitor([...this.#cookies.values()])
  }

  /** A request from this browser, with the cookies its address gets. */
  request(address: string | URL | Request, init?: Sent): Request {
    const request = new Request(address instanceof Request ? address : new URL(address, site), init)
    if (init?.cf) {
      Object.assign(request, { cf: init.cf })
    }
    const { hostname } = new URL(request.url)
    const cookies = [...this.#cookies.values()].filter(
      ({ domain, isShared }) => hostname === domain || (isShared && hostname.endsWith(`.${domain}`))
    )
    if (cookies.length > 0) {
      request.headers.set("cookie", cookies.map(({ name, value }) => `${name}=${value}`).join("; "))
    }
    if (request.method !== "GET") {
      request.headers.set("origin", site.origin)
    }
    return request
  }

  /** Sends a request, and keeps the cookies that come back. */
  async send(address: string | URL | Request, init?: Sent): Promise<Response> {
    const request = this.request(address, init)
    const response = await track(server(request))
    for (const line of response.headers.getSetCookie()) {
      const { isGone, ...cookie } = parseCookie(line, new URL(request.url).hostname)
      if (isGone) {
        this.#cookies.delete(cookie.name)
      } else {
        this.#cookies.set(cookie.name, cookie)
      }
    }
    return response
  }
}

/** Signs someone in or up, in a new browser. */
async function enter(path: "sign-in" | "sign-up", person: { email: string; name?: string }): Promise<Visitor> {
  const visitor = new Visitor()
  const response = await visitor.send(`/api/auth/${path}/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...person, password: demoPassword })
  })
  if (!response.ok) {
    throw new Error(`${person.email} couldn't ${path}: ${await response.text()}`)
  }
  return visitor
}

/** Someone who signed up by themselves, so they aren't in an organization. */
export const joinAs = async (name: string) => enter("sign-up", { name, email: `${name.toLowerCase()}@example.com` })

const browsers = new Map<Person, Visitor>()

/** Signs one of the three in, in a new browser. Everyone's first organization is the studio, so that's what opens. */
export const signInAs = async (person: Person) => enter("sign-in", { email: `${person}@example.com` })

/** Signs in the three people of the studio, once for every test. */
export async function signInEveryone(): Promise<void> {
  for (const person of ["ada", "grace", "alan"] as const) {
    browsers.set(person, await signInAs(person))
  }
}

/** Who does something: one of the three, another browser, or a visitor who isn't signed in. */
export type Someone = Person | Visitor | null

/** The browser someone uses, which is a new one unless it's given. */
export function browserOf(who: Someone): Visitor {
  return who instanceof Visitor ? who : ((who && browsers.get(who)?.copy()) ?? new Visitor())
}

let visitor = new Visitor()

/** Whoever is looking, which server functions run for. */
export const currentVisitor = () => visitor

export function setVisitor(who: Someone): void {
  visitor = browserOf(who)
}

/** Calls server functions as someone. */
export async function as<T>(who: Someone, run: () => Promise<T>): Promise<T> {
  const before = visitor
  setVisitor(who)
  try {
    return await run()
  } finally {
    visitor = before
  }
}

/** Calls a feature the way a page does, over HTTP as someone, and gives back what it answered. */
export async function call(
  who: Someone,
  action: `${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`,
  body?: unknown,
  headers?: Record<string, string>
) {
  const [method, path] = action.split(" ") as [string, string]
  const response = await browserOf(who).send(`/api/apps${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  const text = await response.text()
  // Each test says what it expects in the answer, so a wrong shape fails there.
  // oxlint-disable-next-line typescript/no-explicit-any
  const answer: any = text ? JSON.parse(text) : null
  return { status: response.status, body: answer }
}
