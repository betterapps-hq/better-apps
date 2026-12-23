// How the app's server reaches the letters' rooms, wherever they run.
import { letterOf } from "../letters"

/** What a letter's room does for a server. */
export interface LetterRoomStub {
  admit(): Promise<string>
  fetch(request: Request): Promise<Response>
}

export interface LetterRooms {
  /** Lets one page into a letter's room, and returns the ticket it connects with. */
  admit(letterId: string): Promise<string>
  /** Where pages connect to a letter's room. */
  addressOf(letterId: string): string
  /** Hands a page's WebSocket to its letter's room. Rooms in an app of their own take theirs directly. */
  connect?(request: Request, letterId: string): Promise<Response>
}

/** Hands a page's WebSocket to its letter's room. A made-up letter doesn't get one. */
export async function connectTo(room: (letterId: string) => LetterRoomStub, request: Request, letterId: string) {
  if (!letterOf(letterId)) {
    return new Response(null, { status: 404 })
  }
  const isSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket"
  return isSocket ? room(letterId).fetch(request) : new Response(null, { status: 426 })
}

/** Rooms in this app, which exports their class and binds it as `LETTER_ROOM`. `path` is where it takes WebSockets. */
export function ownRooms(path: string): LetterRooms {
  // Found when a letter is first opened, so tools that read the app's configuration in Node can load it.
  const roomFinder = async () => {
    const { env } = (await import("cloudflare:workers")) as {
      env: { LETTER_ROOM?: { getByName(name: string): LetterRoomStub } }
    }
    return (letterId: string) => {
      if (!env.LETTER_ROOM) {
        throw new Error("Letters need a room. Set DEPLOY_TARGET=cloudflare, or PRESENCE_ROOMS_URL for the rooms app.")
      }
      return env.LETTER_ROOM.getByName(letterId)
    }
  }
  return {
    admit: async (letterId) => (await roomFinder())(letterId).admit(),
    addressOf: (letterId) => `${path}/${encodeURIComponent(letterId)}`,
    connect: async (request, letterId) => connectTo(await roomFinder(), request, letterId)
  }
}

/** Rooms in the rooms app, at its address. Both apps have the same secret. */
export function roomsAppAt(url: string, secret: string | undefined): LetterRooms {
  const addressOf = (letterId: string) => `${url.replace(/\/+$/, "")}/letters/${encodeURIComponent(letterId)}`
  return {
    async admit(letterId) {
      const response = await fetch(addressOf(letterId), {
        method: "POST",
        headers: { authorization: `Bearer ${secret ?? ""}` },
        // Following one would send the secret wherever it points.
        redirect: "manual",
        signal: AbortSignal.timeout(10_000)
      })
      if (!response.ok) {
        throw new Error(`The rooms app answered ${response.status} when a page asked to open a letter.`)
      }
      return response.text()
    },
    addressOf
  }
}
