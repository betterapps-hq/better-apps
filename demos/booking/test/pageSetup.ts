// Runs the app's pages without its server. Server functions run where they're called, as whoever is looking, and what
// they'd ask Void and Better Auth for comes from the test's studio. Everything else is the app's own.
import { vi } from "vite-plus/test"
import type { ZodType } from "zod"
import { membersOf, sessionOf } from "./accounts"
import { currentVisit } from "./visit"

/** The request a page's server function would get. */
const readRequest = () => {
  const { studio, who } = currentVisit()
  return new Request(studio.url, { headers: who ? studio.identity.headers(who) : {} })
}

type Middleware = (args: { next: (added?: { context: object }) => Promise<void> }) => Promise<void>
type Handler = (args: { data: unknown; context: object }) => unknown

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (middleware: Middleware) => middleware }),
  createServerFn: () => {
    let input: ZodType | undefined
    let middlewares: Middleware[] = []
    const builder = {
      validator(schema: ZodType) {
        input = schema
        return builder
      },
      middleware(added: Middleware[]) {
        middlewares = added
        return builder
      },
      handler: (run: Handler) => async (args?: { data: unknown }) => {
        const context = {}
        for (const middleware of middlewares) {
          await middleware({ next: async (added) => void Object.assign(context, added?.context) })
        }
        const result = await run({ data: input?.parse(args?.data), context })
        // The page gets it as JSON, with dates and `undefined` the way the network leaves them.
        return result === undefined ? undefined : Response.json(result).json()
      }
    }
    return builder
  }
}))
vi.mock("@tanstack/react-start/server", () => ({ getRequest: readRequest }))

vi.mock("../src/server/app.server", () => ({
  get app() {
    return currentVisit().studio.app
  },
  /** The features, called as whoever is looking. */
  get api() {
    type Method = (input?: unknown, options?: object) => Promise<unknown>
    const features = currentVisit().studio.app.api as unknown as Record<string, Record<string, Method>>
    const bind = (methods: Record<string, Method>) =>
      Object.fromEntries(
        Object.entries(methods).map(([name, method]): [string, Method] => [
          name,
          (input, options) => method(input, { request: readRequest(), ...options })
        ])
      )
    return Object.fromEntries(Object.entries(features).map(([name, methods]) => [name, bind(methods)]))
  },
  get identity() {
    return currentVisit().studio.identity
  },
  get linkHosts() {
    return currentVisit().studio.linkHosts
  },
  handlers: {}
}))
vi.mock("../src/server/records.server", () => ({
  get records() {
    return currentVisit().studio.records
  },
  bookingSite: async (orgId: string) => `${currentVisit().studio.url.origin}/book/${orgId}`
}))
vi.mock("../src/server/organizations.server", () => ({
  findOrganization: async (slug: string) => {
    const { organization } = currentVisit().studio
    return slug === organization.slug ? organization : null
  }
}))
vi.mock("../src/server/sendGuestEmail.server", () => ({ guestLink: async () => null }))
vi.mock("../src/server/url", () => ({ appUrl: new URL("http://booking.localhost") }))
vi.mock("../src/demo/demo.server", () => ({ isDemo: false }))
vi.mock("../src/server/auth.server", () => ({
  auth: {
    api: {
      getSession: async () => sessionOf(currentVisit().who),
      listOrganizations: async () => [currentVisit().studio.organization],
      getFullOrganization: async () => ({
        ...currentVisit().studio.organization,
        members: membersOf(currentVisit().studio.orgId)
      })
    }
  }
}))

/** What the site answers a page's own requests with. */
async function answer(address: string | URL | Request, init?: RequestInit): Promise<Response> {
  const visit = currentVisit()
  const { app, identity, url } = visit.studio
  const request = new Request(address instanceof Request ? address : new URL(address, url), init)
  const { pathname } = new URL(request.url)
  if (pathname === "/api/auth/sign-in/anonymous") {
    // Someone without an account books as Robin.
    visit.who = "robin"
  }
  if (pathname.startsWith("/api/auth/")) {
    return Response.json(sessionOf(visit.who))
  }
  if (visit.who) {
    for (const [name, value] of Object.entries(identity.headers(visit.who))) {
      request.headers.set(name, value)
    }
  }
  return app.handler(request)
}

vi.stubGlobal("fetch", answer)
// The router reads which host it's on from this, and happy-dom doesn't have it.
vi.stubGlobal("origin", window.location.origin)
