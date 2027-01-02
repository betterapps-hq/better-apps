import type { Actor, InferSchemaInput, InferSchemaOutput, Share, StandardSchemaV1 } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { PresenceAdapter } from "./adapter.js"
import type { JsonObject, PersonType, Sends, Status } from "./protocol.js"

/** What a record type's rooms send. Whatever is left out keeps its default. */
export interface SendsSettings {
  /** People's names. On by default. */
  names?: boolean | undefined
  /** People's pictures. On by default. */
  images?: boolean | undefined
  /** Whether each person is `present` or `away`. On by default. */
  status?: boolean | undefined
  /** The app's own values: all of them, or only these top-level keys. On by default when there's a schema. */
  metadata?: boolean | readonly string[] | undefined
  /** Users' ids, to match people to comments or assignees. Off by default. */
  userIds?: boolean | undefined
  /** Who's typing, and where. Off by default. */
  typing?: boolean | undefined
  /** Where each person's mouse is. Off by default. */
  cursors?: boolean | undefined
  /** Which words each person has selected. Off by default. */
  textSelections?: boolean | undefined
}

/** What `sends` can decide by. */
export interface RoomFacts {
  subjectType: string
  subjectId: string
  /** The record's organization, or `null` without one. */
  orgId: string | null
  /** Connections in the room, one for each tab. */
  connections: number
  people: number
  /** What the room sends now. */
  current: Sends
}

/** The settings a record type's rooms use themselves. */
export interface RoomRules {
  /**
   * Let two signed-in users exchange cursors directly while both have one active tab in this room.
   * Off by default. Peers can learn each other's network addresses. Only list trusted STUN servers.
   */
  directCursors?: { stunUrls?: readonly string[] | undefined } | undefined
  /**
   * What the room sends, or a function of facts about the room that returns it. The function runs in the room, so it
   * can't be async or use the app's database. It's asked again when the number of connections changes, at most once
   * every five seconds.
   */
  sends?: SendsSettings | ((facts: RoomFacts) => SendsSettings) | undefined
  /** The schema of the app's own values about each person, an object of up to 4 KB as JSON. It can't be async. */
  metadata?: StandardSchemaV1 | undefined
  /** How many seconds without input, or with every tab hidden, make someone away. `false` is never. */
  awayAfter?:
    | {
        /** From 30 to 86400. The default is 300. */
        idle?: number | false | undefined
        /** From 0 to 86400. The default is 0. */
        hidden?: number | false | undefined
      }
    | undefined
  /** How many connections a room holds, one for each tab. Guests can fill half. The default is 100. */
  maxConnections?: number | undefined
  /**
   * The most messages a second pages send. Each carries everything that changed on its page. A page sends fewer once the
   * room's are shared between more pages.
   */
  maxRate?:
    | {
        /** From one page, from 1 to 120. The default is 60. */
        page?: number | undefined
        /** From every page in a room together, from 10 to 1000. The default is 500. */
        room?: number | undefined
      }
    | undefined
}

/** A record's visitor, for `canJoin`. */
export interface JoinArgs {
  actor: Actor
  subjectType: string
  subjectId: string
}

/** Something shared with a record's visitor, for `canJoinWhenShared`. */
export interface SharedJoinArgs {
  share: Share
  /** The signed-in user, or `null` for anyone else. */
  actor: Actor | null
  subjectType: string
  subjectId: string
}

/** How presence works on one type of record. */
export interface PresenceRules extends RoomRules {
  /**
   * Whether a signed-in user who can see the record, without anything being shared with them, joins its room. Without
   * it they all do, except on a public record, where nobody does.
   */
  canJoin?(args: JoinArgs): boolean | Promise<boolean>
  /**
   * Whether something shared with a visitor, such as a link they opened, lets them into the room. Without it, nothing
   * shared does.
   */
  canJoinWhenShared?(args: SharedJoinArgs): boolean | Promise<boolean>
  /** How many seconds a connection lasts after access was checked, from 180 to 86400. The default is 900. */
  accessTtl?: number | undefined
}

/** The rooms' own settings by record type, as a rooms app takes them. */
export type RoomSubjects = Readonly<Record<string, RoomRules>>

/** How presence works on each type of record that has it. */
export type PresenceSubjects = Readonly<Record<string, PresenceRules>>

/** The options of `presence()`. */
export interface PresenceOptions {
  /** Keeps the rooms: `cloudflarePresence()`, `remotePresence()`, or `localPresence()` in tests. */
  adapter: PresenceAdapter
  subjects: PresenceSubjects
  /** Where the feature's route is, for an app whose handler isn't at `/api/apps`. The default is `/api/apps/presence`. */
  path?: string | undefined
  /** The origin pages reach the app at, when it isn't the one its requests name. */
  baseUrl?: string | undefined
}

/** Someone in a room. Anything the room doesn't send is `null`. */
export interface Person<Metadata = JsonObject> {
  /** Random, the same in all their tabs, and new each time they come back. */
  id: string
  type: PersonType
  /** Empty for a guest, and `null` for a user the identity provider has no name for. */
  name: string | null
  image: string | null
  status: Status | null
  /** What the app shares about them, or `null` until their page shares some. */
  metadata: Metadata | null
  userId: string | null
}

/** One record type's own types, for the hooks. */
export interface RecordTypes {
  subjectType: string
  /** The values a page shares about its own person. */
  metadata: object
  /** Those values as others get them. */
  sharedMetadata: unknown
}

type SettingsOf<Rules> = Rules extends { sends: infer Setting }
  ? Setting extends (...args: never[]) => infer Result
    ? Result
    : Setting
  : unknown

/** Whether a room may send only some of the keys. */
type SendsSomeKeys<Rules> =
  SettingsOf<Rules> extends { metadata?: infer Setting }
    ? [Extract<Setting, readonly string[]>] extends [never]
      ? false
      : true
    : false

type Shared<Rules, Output> = SendsSomeKeys<Rules> extends true ? Partial<Serialized<Output>> : Serialized<Output>

/** The types a record type's rules give it. */
export type RecordTypesOf<SubjectType extends string, Rules> = Rules extends {
  metadata: infer Schema extends StandardSchemaV1
}
  ? {
      subjectType: SubjectType
      metadata: InferSchemaInput<Schema> & object
      sharedMetadata: Shared<Rules, InferSchemaOutput<Schema>>
    }
  : { subjectType: SubjectType; metadata: Record<string, never>; sharedMetadata: never }

/** Each record type's own types, from the options. */
export type TypesOf<Options extends PresenceOptions> = {
  [SubjectType in keyof Options["subjects"] & string]: RecordTypesOf<SubjectType, Options["subjects"][SubjectType]>
}
