// How the app's server reaches the pages' rooms, wherever they run.
import type { PageOutline } from "./outline"
import type { Pass } from "./pageRoom"

/** What a page's room does for a server. */
export interface PageRoomStub {
  admit(pass: Pass): Promise<string>
  outline(): Promise<PageOutline>
  recheck(): Promise<void>
  clear(): Promise<void>
  fetch(request: Request): Promise<Response>
}

export interface PageRooms {
  /** Lets one tab into a page's room, and returns the ticket it connects with. */
  admit(pageId: string, pass: Pass): Promise<string>
  /** Reads a page's title and words. */
  outline(pageId: string): Promise<PageOutline>
  /** Has every tab that has a page open ask again whether it may. */
  recheck(pageId: string): Promise<void>
  /** Deletes a page's text. */
  clear(pageId: string): Promise<void>
  /** Where tabs connect to a page's room. */
  addressOf(pageId: string): string
  /** Hands a tab's WebSocket to its page's room. Rooms in an app of their own take theirs directly. */
  connect?(request: Request, pageId: string): Promise<Response>
}

/** Hands a tab's WebSocket to its page's room, which only takes one with a ticket. */
export async function connectTo(room: PageRoomStub, request: Request): Promise<Response> {
  const isSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket"
  return isSocket ? room.fetch(request) : new Response(null, { status: 426 })
}

/** What the rooms app does when the app's server asks it to, as the last part of the address it asks at. */
export const questions = {
  admit: async (room: PageRoomStub, { canWrite }: Partial<Pass>) => room.admit({ canWrite: canWrite === true }),
  outline: async (room: PageRoomStub) => room.outline(),
  recheck: async (room: PageRoomStub) => room.recheck(),
  clear: async (room: PageRoomStub) => room.clear()
} satisfies Record<string, (room: PageRoomStub, given: Partial<Pass>) => Promise<unknown>>

/** Rooms in this app, which exports their class and binds it as `PAGE_ROOM`. `path` is where it takes WebSockets. */
export function ownRooms(path: string): PageRooms {
  // Found when a page is first opened, so tools that read the app's configuration in Node can load it.
  const roomOf = async (pageId: string) => {
    const { env } = (await import("cloudflare:workers")) as {
      env: { PAGE_ROOM?: { getByName(name: string): PageRoomStub } }
    }
    if (!env.PAGE_ROOM) {
      throw new Error("Pages need a room. Set DEPLOY_TARGET=cloudflare, or PRESENCE_ROOMS_URL for the rooms app.")
    }
    return env.PAGE_ROOM.getByName(pageId)
  }
  return {
    admit: async (pageId, pass) => (await roomOf(pageId)).admit(pass),
    outline: async (pageId) => (await roomOf(pageId)).outline(),
    recheck: async (pageId) => (await roomOf(pageId)).recheck(),
    clear: async (pageId) => (await roomOf(pageId)).clear(),
    addressOf: (pageId) => `${path}/${encodeURIComponent(pageId)}`,
    connect: async (request, pageId) => connectTo(await roomOf(pageId), request)
  }
}

/** Rooms in the rooms app, at its address. Both apps have the same secret. */
export function roomsAppAt(url: string, secret: string | undefined): PageRooms {
  const addressOf = (pageId: string) => `${url.replace(/\/+$/, "")}/pages/${encodeURIComponent(pageId)}`
  const ask = async (pageId: string, question: keyof typeof questions, given: Partial<Pass> = {}) => {
    const response = await fetch(`${addressOf(pageId)}/${question}`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret ?? ""}`, "content-type": "application/json" },
      body: JSON.stringify(given),
      // Following one would send the secret wherever it points.
      redirect: "manual",
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) {
      throw new Error(`The rooms app answered ${response.status} when asked to ${question} a page.`)
    }
    return response.json() as unknown
  }
  return {
    admit: async (pageId, pass) => (await ask(pageId, "admit", pass)) as string,
    outline: async (pageId) => (await ask(pageId, "outline")) as PageOutline,
    recheck: async (pageId) => {
      await ask(pageId, "recheck")
    },
    clear: async (pageId) => {
      await ask(pageId, "clear")
    },
    addressOf
  }
}
