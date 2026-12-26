import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import { invoice, setup, teamShare, users } from "../test/app.js"
import { localPresence, presence, type PresenceSubjects } from "./index.js"

const tick = async (ms = 60) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-05T09:00:00Z") }))
afterEach(() => vi.useRealTimers())

describe("who joins", () => {
  it("lets in the team, and nobody a record is only shared with", async () => {
    const { refusal } = setup({ canJoinWhenShared: undefined })
    expect(await refusal({ userId: "ada" })).toBeNull()
    expect(await refusal({ userId: "gus" })).toBe("NOT_FOUND")
    expect(await refusal({})).toBe("UNAUTHENTICATED")
    expect(await refusal({ shares: [teamShare], guest: "a" })).toBe("UNAUTHENTICATED")
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBe("FORBIDDEN")
    expect(await refusal({ userId: "ada" }, { subjectType: "order" })).toBe("INVALID_INPUT")
    expect(await refusal({ userId: "ada" }, { subjectId: "x".repeat(256) })).toBe("INVALID_INPUT")
  })

  it("asks `canJoin` only about people the app's own rules let see the record", async () => {
    const canJoin = vi.fn<(args: { actor: { userId: string } }) => boolean>(({ actor }) => actor.userId === "ada")
    const { refusal } = setup({ canJoin })
    expect(await refusal({ userId: "ada" })).toBeNull()
    expect(await refusal({ userId: "bob" })).toBe("FORBIDDEN")
    canJoin.mockClear()
    expect(await refusal({ userId: "gus", shares: [{ subjectId: "inv-1" }] })).toBe("FORBIDDEN")
    expect(canJoin).not.toHaveBeenCalled()
  })

  it("lets in someone with a share the app says yes to, one yes among several being enough", async () => {
    const { refusal } = setup()
    const plain = { subjectId: "inv-1" }
    expect(await refusal({ shares: [plain], guest: "a" })).toBe("UNAUTHENTICATED")
    expect(await refusal({ shares: [plain, teamShare], guest: "a" })).toBeNull()
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBeNull()
    // Nothing tells a guest without the cookie from another.
    expect(await refusal({ shares: [teamShare] })).toBe("UNAUTHENTICATED")
  })

  it("lets nobody into a public record's room without a `canJoin`", async () => {
    const page = { subjectType: "page", subjectId: "home" }
    const { refusal } = setup()
    expect(await refusal({ userId: "ada" }, page)).toBeNull()
    expect(await refusal({ userId: "gus" }, page)).toBe("FORBIDDEN")
    expect(await refusal({}, page)).toBe("UNAUTHENTICATED")
    const open = setup({}, { subjects: { page: {} } })
    expect(await open.refusal({ userId: "ada" }, page)).toBe("FORBIDDEN")
  })

  it("names each kind of visitor, and never says which guest or person they are", async () => {
    const { enter } = setup()
    const ada = await enter({ userId: "ada" })
    await enter({ shares: [{ ...teamShare, person: { id: "sam@client.test", name: "Sam Reyes" } }] })
    await enter({ shares: [teamShare], guest: "a" })
    await enter({ userId: "gus", shares: [teamShare] })
    await tick()
    expect([...ada.people.values()].map(({ type, name, image, userId }) => ({ type, name, image, userId }))).toEqual([
      { type: "user", name: "Ada Lovelace", image: "https://img.test/ada.png", userId: "ada" },
      { type: "external", name: "Sam Reyes", image: null, userId: null },
      { type: "guest", name: "", image: null, userId: null },
      { type: "user", name: "Gus Globex", image: null, userId: "gus" }
    ])
    expect([...ada.people.keys()].every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true)
    expect(JSON.stringify(ada.messages)).not.toContain("sam@client.test")
  })

  it("passes on only pictures a page may load, and cuts long names", async () => {
    const images = {
      "https://img.test/a.png": true,
      "/avatars/a.png": true,
      "//img.test/a.png": false,
      "/\\img.test/a.png": false,
      "javascript:alert(1)": false,
      "data:image/png;base64,AA": false,
      [`https://img.test/${"a".repeat(2048)}`]: false
    }
    for (const [image, isPassedOn] of Object.entries(images)) {
      const { enter, identity } = setup()
      vi.spyOn(identity, "getUsers").mockResolvedValue([{ id: "ada", name: `${"a".repeat(199)}😀`, image }])
      const ada = await enter({ userId: "ada" })
      await tick()
      expect(ada.me().image).toBe(isPassedOn ? image : null)
      expect(ada.me().name).toBe("a".repeat(199))
    }
  })

  it("keeps organizations' rooms apart, and joins as nobody without an actor or a request", async () => {
    const orgOf = vi.fn<() => string>(() => "acme")
    const both = { canView: () => true, getOrgId: orgOf }
    const { enter, api } = setup({}, {}, { invoice: both })
    const ada = await enter({ userId: "ada" })
    orgOf.mockReturnValue("globex")
    await enter({ userId: "gus" })
    await tick()
    expect(ada.others()).toEqual([])
    expect(await api.list(invoice)).toMatchObject([{ userId: "gus" }])
    expect(await api.list({ ...invoice, orgId: "acme" })).toMatchObject([{ userId: "ada" }])
    await expect(api.connect(invoice)).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
  })
})

describe("the server's view", () => {
  it("lists people with their user ids, whatever the room sends", async () => {
    const { enter, api } = setup({ sends: { names: false } })
    const ada = await enter({ userId: "ada" })
    await enter({ userId: "ada" })
    ada.send({ status: "away" })
    await tick()
    expect(await api.list(invoice)).toEqual([
      {
        id: ada.me().id,
        type: "user",
        name: null,
        image: users[0].image,
        status: "present",
        metadata: null,
        userId: "ada"
      }
    ])
    expect(ada.me().userId).toBeNull()
    expect(await api.list({ subjectType: "invoice", subjectId: "inv-2" })).toEqual([])
    await expect(api.list({ subjectType: "order" as "invoice", subjectId: "1" })).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("disconnects one user or everyone, and refuses tickets and checks from before", async () => {
    const { enter, connect, open, api } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    const waiting = await connect({ userId: "bob" })
    await tick()
    await api.disconnect({ ...invoice, userId: "bob" })
    await tick()
    expect(bob.messages.at(-1)).toEqual({ closing: "ENDED" })
    expect(bob.closedWith()).toBe(4003)
    expect((await open(waiting)).closedWith()).toBe(1006)
    await tick()
    expect(ada.others()).toEqual([])
    expect(ada.closedWith()).toBeNull()
    await api.disconnect(invoice)
    await tick()
    expect(ada.closedWith()).toBe(4003)
    expect(await api.list(invoice)).toEqual([])
  })

  it("checks access again when someone was disconnected while they joined", async () => {
    let isAllowed = true
    const during: { run?: () => Promise<void> } = {}
    const { ask, api } = setup({
      canJoin: async () => {
        const answer = isAllowed
        await during.run?.()
        return answer
      }
    })
    // The app takes access away and disconnects them after the rules said yes, before the room hears of them.
    during.run = async () => {
      delete during.run
      isAllowed = false
      await api.disconnect({ ...invoice, userId: "bob" })
    }
    const answer = ask({ userId: "bob" })
    // It waits a second in between, in case the app's clock and the room's differ.
    await tick(500)
    await tick(1000)
    expect((await answer).status).toBe(403)
  })
})

describe("the feature's options", () => {
  const make = (subjects: PresenceSubjects, options: object = {}) =>
    presence({ adapter: localPresence(), subjects, ...options })

  it("are checked when the app starts", () => {
    const schema = z.object({ field: z.string() })
    const refused: [PresenceSubjects, RegExp][] = [
      [{}, /at least one subject type/],
      [{ invoice: { accessTtl: 60 } }, /`accessTtl` must be a whole number from 180 to 86400/],
      [{ invoice: { maxConnections: 1 } }, /`maxConnections` must be a whole number from 2/],
      [{ invoice: { maxRate: { page: 200 } } }, /`maxRate.page` must be a whole number from 1 to 120/],
      [{ invoice: { maxRate: { room: 5 } } }, /`maxRate.room` must be a whole number from 10 to 1000/],
      [{ invoice: { awayAfter: { idle: 10 } } }, /`awayAfter.idle` must be a whole number from 30/],
      [{ invoice: { awayAfter: { hidden: -1 } } }, /`awayAfter.hidden` must be a whole number from 0/],
      [{ invoice: { sends: { cursor: true } as object } }, /has no `cursor` setting/],
      [{ invoice: { sends: { cursors: "yes" } as object } }, /`sends.cursors` must be true or false\./],
      [{ invoice: { sends: { metadata: [1] } as object, metadata: schema } }, /true or false, or a list of keys/],
      [{ invoice: { sends: { metadata: true } } }, /needs a `metadata` schema/]
    ]
    for (const [subjects, message] of refused) {
      expect(() => make(subjects)).toThrow(message)
    }
    expect(() => make({ invoice: {} }, { path: "/" })).toThrow(/must be a path/)
    expect(() => make({ invoice: {} }, { baseUrl: "https://app.test/apps" })).toThrow(/must be an origin/)
    expect(() =>
      make({ invoice: { awayAfter: { idle: false, hidden: 60 }, accessTtl: 180, maxRate: { page: 20 } } })
    ).not.toThrow()
  })

  it("say where rooms are, for adapters that keep them in this app", async () => {
    const opened: string[] = []
    const adapter = {
      createRooms: () => ({
        join: async () => ({ ticket: "abc", room: "room 1" }),
        list: async () => [],
        disconnect: async () => undefined,
        open: async (_request: Request, room: string) => {
          opened.push(room)
          return new Response("opened")
        }
      })
    }
    const url = async (options: object, context: object) => {
      const { api } = setup({}, { adapter, ...options })
      return (await api.connect(invoice, context as never)).url
    }
    const { app, identity, headersOf, ask } = setup({}, { adapter })
    const actor = identity.actor("ada")
    expect(await (await ask({ userId: "ada" })).json()).toEqual({
      url: "wss://app.test/api/apps/presence/rooms/room%201",
      ticket: "abc"
    })
    expect(await url({ baseUrl: "http://localhost:3000", path: "apps/presence/" }, { actor })).toBe(
      "ws://localhost:3000/apps/presence/rooms/room%201"
    )
    expect(await url({}, { actor })).toBe("/api/apps/presence/rooms/room%201")
    const get = async (headers: Record<string, string>) =>
      app.handler(
        new Request("https://app.test/api/apps/presence/rooms/room%201", { headers: { ...headersOf({}), ...headers } })
      )
    expect((await get({})).status).toBe(426)
    expect(await (await get({ upgrade: "websocket" })).text()).toBe("opened")
    expect(opened).toEqual(["room 1"])
  })
})
