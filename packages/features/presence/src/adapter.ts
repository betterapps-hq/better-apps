import type { Person, RoomSubjects } from "./options.js"
import type { PersonType } from "./protocol.js"

/** The record a room is for, in the organization that owned it when the room was named. */
export interface RoomRef {
  subjectType: string
  subjectId: string
  orgId: string | null
}

/** Names a record's room. Ids that repeat across organizations never share one. */
export function roomName({ subjectType, subjectId, orgId }: RoomRef): string {
  return JSON.stringify([orgId ?? "", subjectType, subjectId])
}

/** Someone the app's rules let into a room, as its server tells the room. */
export interface Arrival {
  /** Tells people apart in the room. Pages never see it. */
  key: string
  type: PersonType
  name: string | null
  image: string | null
  userId: string | null
  /** Whether they count toward the guests' half of the room, since one browser can pose as many people like them. */
  limited: boolean
  /** The browser tab that's joining. */
  tab: string
  /** When the app began checking their access, in milliseconds since 1970. */
  checkedAt: number
  /** Milliseconds their connection lasts from then. */
  ttl: number
}

/**
 * Why a room doesn't let someone in. `OUTDATED` means their access was checked before the app disconnected them, or too
 * long ago, so the app checks it again.
 */
export type Refusal = "OUTDATED" | "LIMIT_EXCEEDED" | "RATE_LIMITED"

/** What a room answers when someone is about to join. */
export type JoinAnswer =
  | {
      /** Opens one connection, within a minute. */
      ticket: string
      /** The room's id in this app's own route. */
      room: string
      /** The room's whole address, when it isn't this app's own. */
      url?: string | undefined
    }
  | { refused: Refusal }

/** The rooms an adapter keeps. */
export interface PresenceRooms {
  /** Tells a room who's coming. */
  join(room: RoomRef, arrival: Arrival): Promise<JoinAnswer>
  /** Everyone in a room, with `userId` filled in. */
  list(room: RoomRef): Promise<Person[]>
  /** Closes a room's connections, or one user's, and refuses anyone whose access was checked before. */
  disconnect(room: RoomRef, options: { userId: string | null }): Promise<void>
  /** Answers a WebSocket to one of this app's own rooms. Without it, the feature has no route. */
  open?(request: Request, room: string): Promise<Response>
}

/** Keeps the rooms presence needs a long-lived server for. */
export interface PresenceAdapter {
  /** Called once, when the feature is created. */
  createRooms(options: { subjects: RoomSubjects }): PresenceRooms
}
