// How the app's server reaches the pages' rooms.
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
  /** Hands a tab's WebSocket to its page's room, which only takes one with a ticket. */
  connect(request: Request, pageId: string): Promise<Response>
}

/** Rooms in this app, which exports their class and binds it as `PAGE_ROOM`. `path` is where it takes WebSockets. */
export function ownRooms(path: string): PageRooms {
  // Found when a page is first opened, so tools that read the app's configuration in Node can load it.
  const roomOf = async (pageId: string) => {
    const { env } = (await import("cloudflare:workers")) as {
      env: { PAGE_ROOM?: { getByName(name: string): PageRoomStub } }
    }
    if (!env.PAGE_ROOM) {
      throw new Error("Pages need a room. Set DEPLOY_TARGET=cloudflare.")
    }
    return env.PAGE_ROOM.getByName(pageId)
  }
  return {
    admit: async (pageId, pass) => (await roomOf(pageId)).admit(pass),
    outline: async (pageId) => (await roomOf(pageId)).outline(),
    recheck: async (pageId) => (await roomOf(pageId)).recheck(),
    clear: async (pageId) => (await roomOf(pageId)).clear(),
    addressOf: (pageId) => `${path}/${encodeURIComponent(pageId)}`,
    connect: async (request, pageId) => {
      const isSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket"
      return isSocket ? (await roomOf(pageId)).fetch(request) : new Response(null, { status: 426 })
    }
  }
}

/** A PostgreSQL-backed document checks read and write access on every exchange. */
export interface PageDocuments {
  sync(pageId: string, vector: string, update?: string): Promise<{ vector: string; update: string }>
  outline(pageId: string): Promise<PageOutline>
}
