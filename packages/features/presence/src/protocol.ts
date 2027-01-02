// What pages and rooms say to each other over a WebSocket, as JSON. A page sends one message with everything that changed
// since its last, always the latest values, and a room sends everyone's changes together.
import type { InputIssue } from "better-apps"
import type { JsonValue } from "better-apps/client"

/** The WebSocket subprotocol a page asks for and the room answers with. */
export const subprotocol = "better-apps-presence"

/** Starts the second subprotocol a page asks for, which carries its ticket. It stays out of logged addresses there. */
export const ticketPrefix = "ticket."

/** What a page sends about every 30 seconds, and the answer, which don't wake a sleeping room. */
export const ping = { request: "ping", response: "pong" } as const

export type JsonObject = { [key: string]: JsonValue }

/** What someone is in a room: a signed-in user, a person a share was made for, or a guest a share for anyone let in. */
export type PersonType = "user" | "external" | "guest"

/** `present` when someone has the record in a visible tab they used lately, else `away`. */
export type Status = "present" | "away"

/** A spot on a page, as an anchor kind and its value. The room passes it on without reading it. */
export interface Place {
  kind: string
  value: JsonObject
}

/** Where a mouse is, and when, in milliseconds on its page's own clock. Others play its movement back by these times. */
export interface CursorPlace extends Place {
  /** When it was there. */
  at: number
  /** When it started to move, after it last rested. */
  since: number
}

/** What a room sends now. `metadata` can be a list of the keys to send. */
export interface Sends {
  names: boolean
  images: boolean
  status: boolean
  metadata: boolean | readonly string[]
  userIds: boolean
  typing: boolean
  cursors: boolean
  textSelections: boolean
}

/** Who someone in a room is. */
export interface Profile {
  id: string
  type: PersonType
  name: string | null
  image: string | null
  userId: string | null
}

/** Someone in a room as everyone gets them, with `null` for what the room doesn't send. */
export interface PersonState extends Profile {
  status: Status | null
  metadata: JsonObject | null
  cursor: CursorPlace | null
  selection: Place | null
}

/** What changed about someone. A new person has every field. */
export type PersonChange = Pick<PersonState, "id"> & Partial<PersonState> & { typing?: string | null }

/** How long a tab goes without input, or stays hidden, before its person is away, in seconds. `false` is never. */
export interface AwayAfter {
  idle: number | false
  hidden: number | false
}

/** Why a room closes a connection. */
export type ClosingReason =
  /** Another tab of the same person took its place. */
  | "REPLACED"
  /** The same tab joined again, which is how its access is checked again. */
  | "RENEWED"
  /** Its time was up, or the app disconnected it. The page may join again. */
  | "ENDED"
  /** It kept sending more than its share. */
  | "RATE_LIMITED"

/** The WebSocket close code for each reason. */
export const closeCodes: Readonly<Record<ClosingReason, number>> = {
  REPLACED: 4001,
  RENEWED: 4002,
  ENDED: 4003,
  RATE_LIMITED: 4004
}

/** The room assigns a new key when either socket changes. Only the room chooses the other person. */
export type CursorPeer = { id: string; key: string; offer: boolean; stunUrls: readonly string[] }
export type CursorSignal = { key: string; type: "offer" | "answer"; sdp: string }

/** What a page sends. Anything left out hasn't changed. */
export interface PageMessage {
  signal?: CursorSignal
  status?: Status
  /** Someone used this tab after another of theirs, so what it shares is what others see. */
  used?: true
  /** This tab's whole value, with a number the room answers with. */
  metadata?: { seq: number; value: JsonObject }
  cursor?: CursorPlace | null
  selection?: Place | null
  /** Where a key was just pressed, `""` for the record as a whole, or `null` once they stop. */
  typing?: string | null
}

/** What a room sends one page, or everyone. */
export interface RoomMessage {
  peer?: CursorPeer | null
  signal?: CursorSignal
  /** The first message a page gets. */
  welcome?: { me: Profile; expiresIn: number; awayAfter: AwayAfter }
  sends?: Sends
  /** How many messages a second a page may send. */
  rate?: number
  /** Everyone in the room, beside `welcome`. */
  people?: PersonState[]
  changes?: PersonChange[]
  left?: string[]
  /** Whether this tab is the one others see its person's cursor, selection and `metadata` from. */
  current?: boolean
  /** The `metadata` the room took. */
  accepted?: number
  /** The `metadata` the room refused, and why. */
  rejected?: { seq: number; message: string; issues?: InputIssue[] }
  /** The room dropped something this page sent, so it sends everything it shares again. */
  resend?: true
  /** The last message before the room closes the connection. */
  closing?: ClosingReason
}
