// The app as it's deployed, on Cloudflare's own runtime, with Better Pages' side of each kind of room talking to it.
import { presence, type PresenceAdapter } from "@better-apps/presence"
import { remotePresence } from "@better-apps/presence-cloudflare"
import { createPresenceClient } from "@better-apps/presence/client"
import { presenceHttp } from "@better-apps/presence/http"
import { createTestApp as createMainApp } from "@better-apps/testing"
import { createBetterAppsClient } from "better-apps/client"
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test"
import { createTestApp, type TestApp } from "void/testing"
import { Doc, XmlElement, XmlText } from "yjs"
import { roomRules } from "../../collab-editor/src/roomRules"
import { textField } from "../../collab-editor/src/text/protocol"
import { roomsAppAt } from "../../collab-editor/src/text/rooms"
import { createTextLink } from "../../collab-editor/src/text/textLink"

const secret = "a".repeat(32)

let app: TestApp
beforeAll(async () => {
  app = await createTestApp({ vars: { PRESENCE_SECRET: secret } })
  // Where Better Pages' tabs are. From https they'd only connect to an address that has it too.
  vi.stubGlobal("location", new URL("http://pages.test"))
})
beforeEach(async () => app.reset())
afterAll(async () => app.dispose())

const until = async (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 15_000, interval: 20 })

const roomsWith = (given: string) => roomsAppAt(app.url.href, given)

/** Opens a page's text in a tab, with a ticket the main app's server got it. */
async function openText(pageId: string, { canWrite = true, ticket }: { canWrite?: boolean; ticket?: string } = {}) {
  const rooms = roomsWith(secret)
  const doc = new Doc()
  const events = { synced: vi.fn<() => void>(), answered: vi.fn<() => void>(), gone: vi.fn<() => void>() }
  const link = createTextLink(
    doc,
    { address: rooms.addressOf(pageId), ticket: ticket ?? (await rooms.admit(pageId, { canWrite })) } as never,
    events
  )
  onTestFinished(link.close)
  const text = doc.getXmlFragment(textField)
  return {
    events,
    /** Adds a line to the end of the page. */
    write(words: string) {
      const line = new XmlElement("paragraph")
      line.insert(0, [new XmlText(words)])
      text.push([line])
    },
    words: () =>
      text
        .toString()
        .replaceAll(/<[^>]+>/g, " ")
        .trim()
  }
}

describe("a page's text", () => {
  it("goes from one tab to the others, and the main app's server can read it", async () => {
    const [ada, bob] = [await openText("open-day"), await openText("open-day")]
    await until(() => expect(bob.events.synced).toHaveBeenCalled())
    ada.write("Doors open at ten.")
    await until(() => expect(bob.words()).toContain("Doors open at ten."))
    const { outline } = roomsWith(secret)
    expect((await outline("open-day")).words).toContain("Doors open at ten.")
    expect((await outline("another")).words).toBe("")
  })

  it("can't be changed by someone who may only read it", async () => {
    const [ada, reader] = [await openText("open-day"), await openText("open-day", { canWrite: false })]
    await until(() => expect(reader.events.synced).toHaveBeenCalled())
    reader.write("Not from me.")
    ada.write("Doors open at ten.")
    await until(() => expect(reader.words()).toContain("Doors open at ten."))
    expect(ada.words()).not.toContain("Not from me.")
    expect((await roomsWith(secret).outline("open-day")).words).not.toContain("Not from me.")
  })

  it("opens once with each ticket, and only on the page it's for", async () => {
    const ticket = await roomsWith(secret).admit("open-day", { canWrite: true })
    const elsewhere = await openText("another", { ticket })
    await until(() => expect(elsewhere.events.gone).toHaveBeenCalled())
    const first = await openText("open-day", { ticket })
    await until(() => expect(first.events.synced).toHaveBeenCalled())
    const second = await openText("open-day", { ticket })
    await until(() => expect(second.events.gone).toHaveBeenCalled())
    expect(second.events.synced).not.toHaveBeenCalled()
    expect(first.events.gone).not.toHaveBeenCalled()
  })

  it("closes in every tab when the main app wants them to ask again, and is still there when they do", async () => {
    const tabs = [await openText("open-day"), await openText("open-day")]
    for (const { events } of tabs) {
      await until(() => expect(events.synced).toHaveBeenCalled())
    }
    tabs[0]!.write("Doors open at ten.")
    await until(() => expect(tabs[1]!.words()).toContain("Doors open at ten."))
    await roomsWith(secret).recheck("open-day")
    for (const { events } of tabs) {
      await until(() => expect(events.gone).toHaveBeenCalled())
    }
    const back = await openText("open-day")
    await until(() => expect(back.words()).toContain("Doors open at ten."))
  })

  it("closes in every tab when the page is deleted", async () => {
    const ada = await openText("open-day")
    await until(() => expect(ada.events.synced).toHaveBeenCalled())
    await roomsWith(secret).clear("open-day")
    await until(() => expect(ada.events.gone).toHaveBeenCalled())
  })
})

const people = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme" },
  { id: "bob", name: "Bob Babbage", orgId: "acme" }
] as const

/** Better Pages' server, with its rooms in this app. */
const pagesWith = (adapter: PresenceAdapter) =>
  createMainApp({
    users: people,
    subjects: { page: { getOrgId: () => "acme", canView: ({ actor }) => actor.orgId === "acme" } },
    features: [presence({ adapter, subjects: { page: roomRules.page } })]
  })

const presenceWith = (given: string) => pagesWith(remotePresence({ url: () => app.url.href, secret: given }))

describe("who's on a page", () => {
  /** Opens a page as someone. */
  function openPage({ app: main, identity }: ReturnType<typeof presenceWith>, who: "ada" | "bob") {
    const client = createBetterAppsClient<typeof main>({
      baseURL: "http://pages.test",
      http: { presence: presenceHttp },
      fetch: async (url, init) => {
        const request = new Request(url, init as RequestInit)
        for (const [name, value] of Object.entries(identity.headers(who))) {
          request.headers.set(name, value)
        }
        return main.handler(request)
      }
    })
    const record = createPresenceClient(client).record({ subjectType: "page", subjectId: "open-day" })
    const leave = record.open()
    onTestFinished(leave)
    return { record, leave, others: () => record.store.getSnapshot().others }
  }

  it("is seen by everyone on it, with where each one's caret is", async () => {
    const pages = presenceWith(secret)
    const [ada, bob] = [openPage(pages, "ada"), openPage(pages, "bob")]
    const caret = { anchor: { tname: "text" }, head: { tname: "text", assoc: -1 }, at: 20, since: 10 }
    ada.record.start({ caret, isPointing: false, writer: 7, said: 0 })
    await until(() =>
      expect(bob.others()).toMatchObject([{ name: "Ada Lovelace", userId: "ada", metadata: { caret, writer: 7 } }])
    )
    await until(() => expect(ada.others()).toMatchObject([{ name: "Bob Babbage", userId: "bob" }]))
    const list = async () => pages.app.api.presence.list({ subjectType: "page", subjectId: "open-day" })
    expect((await list()).map(({ name }) => name).toSorted()).toEqual(["Ada Lovelace", "Bob Babbage"])

    bob.leave()
    await until(() => expect(ada.others()).toEqual([]))
  })
})

describe("the secret both apps have", () => {
  const join = async (given: string) =>
    presenceWith(given).app.api.presence.connect(
      { subjectType: "page", subjectId: "open-day" },
      { actor: { userId: "ada", orgId: "acme", roles: [] } }
    )

  it("keeps out an app with another one", async () => {
    const wrong = "b".repeat(32)
    await expect(roomsWith(wrong).admit("open-day", { canWrite: true })).rejects.toThrow("answered 401")
    await expect(join(wrong)).rejects.toThrow("refused the secret")
  })

  it("lets nobody in while it's too short to protect anything", async () => {
    const short = "a".repeat(31)
    await using open = await createTestApp({ vars: { PRESENCE_SECRET: short } })
    await expect(roomsAppAt(open.url.href, short).admit("open-day", { canWrite: true })).rejects.toThrow("answered 401")
    const refused = await open.fetch("/list", { method: "POST", headers: { authorization: `Bearer ${short}` } })
    expect(refused.status).toBe(503)
  })
})

describe("an address that isn't a room's", () => {
  it.each([
    { what: "a page without a WebSocket", path: "/pages/open-day", status: 426 },
    { what: "the app itself", path: "/", status: 404 }
  ])("is refused: $what", async ({ path, status }) => {
    expect((await app.fetch(path)).status).toBe(status)
  })

  // The last is something every object has.
  it.each(["publish", "constructor"])("is refused: a question no room answers, such as %s", async (question) => {
    const response = await app.fetch(`/pages/open-day/${question}`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      body: "{}"
    })
    expect(response.status).toBe(404)
  })
})
