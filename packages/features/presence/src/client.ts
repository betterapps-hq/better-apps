// The framework-free browser half of presence: one connection for each record someone has open, and stores any framework
// binds to. Cursors, selections and typing have stores of their own, so a moving mouse doesn't redraw everyone's
// pictures. It imports no server code.
import type { BetterApp } from "better-apps"
import type { BetterAppsClient, CallOptions, Store } from "better-apps/client"
import { createActivity } from "./activity.js"
import type { ConnectResult } from "./feature.js"
import type { PageSocketConstructor } from "./local.js"
import type { PresenceOptions, RecordTypes, TypesOf } from "./options.js"
import { createRecord, type RecordContext } from "./record.js"
import type { PresenceState, ReadPlace, SharedCursor, SharedPlace, SharedTyping } from "./view.js"

export { createGlide, type Glide, type GlidePoint, type GlideStop } from "./glide.js"
export type { PageSocket, PageSocketConstructor } from "./local.js"
export type { Person, RecordTypes } from "./options.js"
export type { CursorPlace, JsonObject, PersonType, Place, Sends, Status } from "./protocol.js"
export type { ConnectionState, PresenceState, ReadPlace, SharedCursor, SharedPlace, SharedTyping } from "./view.js"

type PresenceFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "presence" }> : never

/** An app's own types for each record type with presence, from `typeof app`, such as `AppPresenceTypes<App>["invoice"]`. */
export type AppPresenceTypes<App> =
  PresenceFeatureOf<App> extends { options: infer Options extends PresenceOptions }
    ? TypesOf<Options>
    : Record<string, RecordTypes>

/** Which record a room is for. */
export interface Subject<SubjectType extends string = string> {
  subjectType: SubjectType
  subjectId: string
}

/** One record's room, as this page sees it. */
export interface PresenceRecord<Types extends RecordTypes = RecordTypes> {
  store: Store<PresenceState<Types>>
  /** Other people's cursors, selections and typing. Empty while the room doesn't send them. */
  cursors: Store<readonly SharedCursor[]>
  selections: Store<readonly SharedPlace[]>
  typing: Store<readonly SharedTyping[]>
  /** Joins the room, or keeps this page in it. Returns a function that leaves, once everything that joined has left. */
  open(): () => void
  /** Shares starting values. They count only while this tab has none. */
  start(metadata: Types["metadata"]): void
  /** Replaces the top-level keys it's given in this tab's own values. */
  update(changes: Partial<Types["metadata"]>): void
  /** Shares a cursor, or takes it back with `null`. `at` is when the mouse was there, as an event's `timeStamp` says. */
  shareCursor(read: ReadPlace | null, at?: number): void
  /** Shares a selection, or takes it back with `null`. */
  shareSelection(read: ReadPlace | null): void
  /** Says a key was pressed, in one place on the record or on it as a whole. */
  type(where?: string): void
  /** Says typing there stopped. */
  stopTyping(where?: string): void
}

/** Options for the presence client. */
export interface PresenceClientOptions {
  /** Opens connections in place of the browser's own `WebSocket`, such as `localPresence().WebSocket` in tests. */
  WebSocket?: PageSocketConstructor | undefined
}

/** The presence client: every record's room this page has open. */
export interface PresenceClient<Types extends Record<string, RecordTypes> = Record<string, RecordTypes>> {
  /** One record's room. The same record gives the same object. */
  record<SubjectType extends keyof Types & string>(subject: Subject<SubjectType>): PresenceRecord<Types[SubjectType]>
  /** Leaves every room and joins again as whoever is signed in now. Call it when that changes without a page load. */
  reset(): void
}

const clients = new WeakMap<object, PresenceClient>()

const randomTab = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")

/**
 * Creates the presence client for a Better Apps client. Pass `typeof app` as the client's type to get each record
 * type's own types. Each Better Apps client has one, so calling this again with the same client, as the hooks do,
 * returns the one already made.
 */
export function createPresenceClient<App = BetterApp>(
  client: BetterAppsClient<App>,
  options: PresenceClientOptions = {}
): PresenceClient<AppPresenceTypes<App>> {
  let presence = clients.get(client)
  if (!presence) {
    presence = createPresenceClientFor((client as BetterAppsClient).$call, options)
    clients.set(client, presence)
  }
  return presence as unknown as PresenceClient<AppPresenceTypes<App>>
}

function createPresenceClientFor(
  call: (feature: string, action: string, input: unknown, options: CallOptions) => Promise<unknown>,
  options: PresenceClientOptions
): PresenceClient {
  const records = new Map<string, ReturnType<typeof createRecord>>()
  const context: RecordContext = {
    join: async (input, signal) => (await call("presence", "connect", input, { signal })) as ConnectResult,
    WebSocket: () => options.WebSocket ?? (globalThis.WebSocket as unknown as PageSocketConstructor),
    activity: createActivity(),
    tab: randomTab()
  }
  return {
    record<SubjectType extends string>({ subjectType, subjectId }: Subject<SubjectType>): PresenceRecord {
      const key = JSON.stringify([subjectType, subjectId])
      const found = records.get(key) ?? createRecord({ subjectType, subjectId }, context)
      records.set(key, found)
      return found.record
    },
    reset() {
      for (const { reset } of records.values()) {
        reset()
      }
    }
  }
}
