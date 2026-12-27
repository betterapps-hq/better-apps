// Both setups in Cloudflare's own runtime: real rooms, real WebSockets, and the client pages use.
import { presence } from "@better-apps/presence"
import { createPresenceClient } from "@better-apps/presence/client"
import { presenceHttp } from "@better-apps/presence/http"
import { roomName } from "@better-apps/presence/room"
import { createTestApp } from "@better-apps/testing"
import { createBetterAppsClient } from "better-apps/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test"
import { presenceSubjects, secret, subjects, users } from "../test/rules.js"
import { startWorker } from "../test/runtime.js"
import { remotePresence } from "./index.js"

let worker: Awaited<ReturnType<typeof startWorker>>

beforeAll(async () => {
  worker = await startWorker()
}, 60_000)
afterAll(async () => worker.miniflare.dispose())

const until = async (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 8000, interval: 20 })
const newInvoice = () => ({ subjectType: "invoice", subjectId: crypto.randomUUID() }) as const
type Invoice = ReturnType<typeof newInvoice>

/** The main app of a rooms app, running here, with its rooms in the Worker. */
const mainWith = ({ path = "", given = secret }: { path?: string; given?: string } = {}) =>
  createTestApp({
    subjects,
    users,
    features: [
      presence({
        adapter: remotePresence({ url: () => `${worker.url}${path}`, secret: () => given }),
        subjects: presenceSubjects
      })
    ]
  })
const main = mainWith()

async function askServer<Answer>(name: string, input: object): Promise<Answer> {
  const response = await fetch(`${worker.url}/server/${name}`, { method: "POST", body: JSON.stringify(input) })
  return (await response.json()) as Answer
}

const setups = {
  "in the app itself": {
    handle: async (request: Request) => {
      const { pathname } = new URL(request.url)
      return fetch(`${worker.url}${pathname}`, {
        method: request.method,
        headers: request.headers,
        body: await request.text()
      })
    },
    list: async (invoice: Invoice) => askServer<{ name: string; userId: string }[]>("list", invoice),
    disconnect: async (input: Invoice & { userId?: string }) => askServer("disconnect", input)
  },
  "in a rooms app": {
    handle: async (request: Request) => main.app.handler(request),
    list: async (invoice: Invoice) => main.app.api.presence.list(invoice),
    disconnect: async (input: Invoice & { userId?: string }) => main.app.api.presence.disconnect(input)
  }
}

describe.concurrent.each(Object.entries(setups))("rooms %s", (_, { handle, list, disconnect }) => {
  /** Opens a record on someone's page. */
  const openPage = (userId: "ada" | "bob", invoice: Invoice) => {
    const client = createBetterAppsClient<typeof main.app>({
      baseURL: "https://app.test",
      http: { presence: presenceHttp },
      fetch: async (url, init) => {
        const headers = new Headers(init.headers as Record<string, string>)
        for (const [name, value] of Object.entries(main.identity.headers(userId))) {
          headers.set(name, value)
        }
        return handle(new Request(url, { ...init, headers } as RequestInit))
      }
    })
    const record = createPresenceClient(client).record(invoice)
    const leave = record.open()
    return { record, leave, state: record.store.getSnapshot }
  }

  const listedIn = async (invoice: Invoice) => (await list(invoice)).map(({ userId }) => userId).sort()

  it("connects people, who see each other and what they share", async () => {
    const invoice = newInvoice()
    const [ada, bob] = [openPage("ada", invoice), openPage("bob", invoice)]
    ada.record.start({ activeField: "due" })
    ada.record.shareCursor(() => ({ kind: "element", value: { selector: "#total" } }))
    await until(() => {
      expect(ada.state().others).toMatchObject([{ name: "Bob Babbage" }])
      expect(bob.state().others).toMatchObject([
        { name: "Ada Lovelace", userId: "ada", metadata: { activeField: "due" } }
      ])
      expect(bob.record.cursors.getSnapshot()).toMatchObject([{ place: { value: { selector: "#total" } } }])
    })
    expect(await listedIn(invoice)).toEqual(["ada", "bob"])
    bob.leave()
    await until(() => expect(ada.state().others).toEqual([]))
    ada.leave()
    await until(async () => expect(await list(invoice)).toEqual([]))
  })

  it("remembers everyone after a room slept", async () => {
    const invoice = newInvoice()
    const [ada, bob] = [openPage("ada", invoice), openPage("bob", invoice)]
    ada.record.start({ activeField: "due" })
    await until(() => {
      expect(ada.state().me).not.toBeNull()
      expect(bob.state().others).toMatchObject([{ metadata: { activeField: "due" } }])
    })
    const [me, before] = [ada.state().me, bob.state().others]
    await worker.sleep(roomName({ ...invoice, orgId: "acme" }))
    ada.record.type("thread")
    await until(() => expect(bob.record.typing.getSnapshot()).toEqual([{ personId: me?.id, where: "thread" }]))
    expect(bob.state().others).toBe(before)
    expect(await listedIn(invoice)).toEqual(["ada", "bob"])
    ada.leave()
    await until(() => expect(bob.state().others).toEqual([]))
    bob.leave()
  })

  it("tells everyone when someone leaves a room that sleeps", async () => {
    const invoice = newInvoice()
    const [ada, bob] = [openPage("ada", invoice), openPage("bob", invoice)]
    await until(() => expect(bob.state().others).toHaveLength(1))
    await worker.sleep(roomName({ ...invoice, orgId: "acme" }))
    ada.leave()
    await until(() => expect(bob.state().others).toEqual([]))
    expect(await listedIn(invoice)).toEqual(["bob"])
    bob.leave()
  })

  it("closes one user's connections when the app says so, and they join again", async () => {
    const invoice = newInvoice()
    const [ada, bob] = [openPage("ada", invoice), openPage("bob", invoice)]
    await until(() => expect(ada.state().others).toHaveLength(1))
    await disconnect({ ...invoice, userId: "bob" })
    await until(() => {
      expect(bob.state().connection).toBe("reconnecting")
      expect(ada.state().others).toEqual([])
    })
    expect(ada.state().connection).toBe("open")
    await until(() => expect(bob.state()).toMatchObject({ connection: "open", others: [{ userId: "ada" }] }))
    ada.leave()
    bob.leave()
  })
})

describe("a room's address", () => {
  const upgrade = { upgrade: "websocket", connection: "upgrade" }
  const ask = async (path: string, headers: Record<string, string> = upgrade) =>
    (await worker.miniflare.dispatchFetch(`${worker.url}${path}`, { headers })).status

  it("takes only its own tickets, once", async () => {
    const { ticket, url } = await main.app.api.presence.connect(newInvoice(), {
      request: new Request("https://app.test", { headers: main.identity.headers("ada") })
    })
    const { pathname } = new URL(url)
    const offer = (protocols: string) => ask(pathname, { ...upgrade, "sec-websocket-protocol": protocols })
    expect(await ask(pathname)).toBe(403)
    expect(await offer(`better-apps-presence, ticket.${"0".repeat(ticket.length)}`)).toBe(403)
    expect(await offer(`ticket.${ticket}`)).toBe(403)
    expect(await offer(`better-apps-presence, ticket.${ticket}`)).toBe(101)
    expect(await offer(`better-apps-presence, ticket.${ticket}`)).toBe(403)
  })

  it("is one Cloudflare made, and takes only WebSockets", async () => {
    for (const path of ["/rooms/", "/api/apps/presence/rooms/"]) {
      expect(await ask(`${path}${"a".repeat(64)}`)).toBe(404)
      expect(await ask(`${path}made-up`)).toBe(404)
      expect(await ask(`${path}made-up`, {})).toBe(426)
    }
    expect(await ask("/")).toBe(404)
  })
})

describe("the rooms app", () => {
  const arrival = {
    key: "user:ada",
    type: "user",
    name: "Ada",
    image: null,
    userId: "ada",
    limited: false,
    tab: "a",
    checkedAt: Date.now(),
    ttl: 60_000
  } as const
  const post = async (path: string, headers: Record<string, string>, body: object = {}) => {
    const response = await fetch(`${worker.url}${path}`, { method: "POST", headers, body: JSON.stringify(body) })
    return { status: response.status, ...((await response.json()) as { message?: string }) }
  }
  const signed = { authorization: `Bearer ${secret}` }

  it("answers only the app that has its secret", async () => {
    const refused = { status: 401, message: "The secret doesn't match." }
    expect(await post("/list", {})).toEqual(refused)
    expect(await post("/list", { authorization: `Bearer ${secret}x` })).toEqual(refused)
    expect(await post("/list", { authorization: secret })).toEqual(refused)
    expect(await post("/list", signed, { room: { ...newInvoice(), orgId: null } })).toEqual({ status: 200 })
    expect(await post("/other", signed)).toEqual({ status: 404, message: "This app only has presence rooms." })
  })

  it("refuses everything without a long enough secret", async () => {
    const message = "This rooms app needs a secret with at least 32 characters."
    expect(await post("/unprotected/list", { authorization: "Bearer short" })).toEqual({ status: 503, message })
  })

  it.each([
    {
      when: "the two secrets differ",
      setup: { given: "b".repeat(32) },
      message: "The presence rooms app refused the secret. Both apps need the same one."
    },
    {
      when: "the rooms app's secret is too short",
      setup: { path: "/unprotected" },
      message: "The presence rooms app answered 503. This rooms app needs a secret with at least 32 characters."
    },
    {
      when: "the rooms app has no secret",
      setup: { path: "/without-secret" },
      message: "The presence rooms app answered 503. This rooms app needs a secret with at least 32 characters."
    }
  ])("lets nobody from the main app in when $when, and says why", async ({ setup, message }) => {
    const { app } = mainWith(setup)
    const ada = { userId: "ada", orgId: "acme", roles: [] }
    await expect(app.api.presence.connect(newInvoice(), { actor: ada })).rejects.toThrow(message)
  })

  it("says what's missing, so the main app's logs do too", async () => {
    const [report, room] = [{ room: { subjectType: "order", subjectId: "1", orgId: null }, arrival }, newInvoice()]
    expect(await post("/join", signed, report)).toEqual({
      status: 500,
      message: `The room isn't set up for the "order" subject type.`
    })
    expect(await post("/unbound/join", signed, { room, arrival })).toEqual({
      status: 500,
      message: `Presence needs a Durable Object binding named "MISSING" for its rooms, and this app has none.`
    })
  })
})
