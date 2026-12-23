import type { Person, PresenceAdapter } from "@better-apps/presence"
import type { JoinAnswer } from "@better-apps/presence/room"
import { read, readSecret, secretLength, type Setting } from "./secret.js"

/** Options for rooms in an app beside this one. Each can be a function, which runs when a room is used. */
export interface RemotePresenceOptions {
  /** The rooms app's public address, such as `https://example-rooms.example.com`. Pages connect to it too. */
  url: string | undefined | (() => string | undefined)
  /** At least 32 characters, the same in both apps. */
  secret: string | undefined | (() => string | undefined)
}

/** Milliseconds the rooms app has to answer. */
const patience = 10_000

function addressOf(setting: Setting): string {
  const url = read(setting)
  if (!url || !/^https?:$/.test(URL.canParse(url) ? new URL(url).protocol : "")) {
    throw new Error("Presence needs the rooms app's address, which starts with http:// or https://.")
  }
  return url.replace(/\/+$/, "")
}

/** Says what went wrong in words that point at the fix, for the app's `onError`. */
async function problemOf(response: Response): Promise<string> {
  if (response.status === 401) {
    return "The presence rooms app refused the secret. Both apps need the same one."
  }
  if (response.status >= 300 && response.status < 400) {
    return "The presence rooms app answered with a redirect, as it does while its address needs a sign-in."
  }
  const answer = (await response.json().catch(() => null)) as { message?: unknown } | null
  const reason = typeof answer?.message === "string" ? answer.message : "It may not be a presence rooms app."
  return `The presence rooms app answered ${response.status}. ${reason}`
}

/**
 * Keeps rooms in a small app of their own, for platforms that don't run this app's Durable Objects. That app answers
 * with `roomsHandler` from `@better-apps/presence-cloudflare/room`.
 */
export function remotePresence({ url, secret }: RemotePresenceOptions): PresenceAdapter {
  const call = async <Answer>(name: "join" | "list" | "disconnect", input: object): Promise<Answer> => {
    const address = addressOf(url)
    const shared = readSecret(secret)
    if (!shared) {
      throw new Error(`Presence needs the rooms app's secret, with at least ${secretLength} characters.`)
    }
    let response: Response
    try {
      response = await fetch(`${address}/${name}`, {
        method: "POST",
        headers: { authorization: `Bearer ${shared}`, "content-type": "application/json" },
        body: JSON.stringify(input),
        // Following one would send the secret wherever it points.
        redirect: "manual",
        signal: AbortSignal.timeout(patience)
      })
    } catch (cause) {
      throw new Error("The presence rooms app couldn't be reached.", { cause })
    }
    if (!response.ok) {
      throw new Error(await problemOf(response))
    }
    return (await response.json()) as Answer
  }
  return {
    createRooms: () => ({
      async join(room, arrival) {
        const answer = await call<JoinAnswer>("join", { room, arrival })
        return "refused" in answer
          ? answer
          : { ...answer, url: `${addressOf(url).replace(/^http/, "ws")}/rooms/${answer.room}` }
      },
      list: async (room) => call<Person[]>("list", { room }),
      async disconnect(room, { userId }) {
        await call("disconnect", { room, userId })
      }
    })
  }
}
