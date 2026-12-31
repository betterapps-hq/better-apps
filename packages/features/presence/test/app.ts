// A test app with presence on invoices, where each invoice belongs to an organization, and on public pages anyone can
// read. A `shares` feature shares the records a request's `x-shares` header lists, the way links its browser opened do.
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import { defineFeature, type Share, type SubjectDefinition, type Telemetry } from "better-apps"
import { z } from "zod"
import {
  localPresence,
  presence,
  type ConnectResult,
  type PresenceOptions,
  type PresenceSubjects
} from "../src/index.js"
import type { PageMessage, PersonState, RoomMessage } from "../src/protocol.js"

export const users = [
  { id: "ada", name: "Ada Lovelace", image: "https://img.test/ada.png", orgId: "acme", roles: ["admin"] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] },
  { id: "gus", name: "Gus Globex", orgId: "globex", roles: [] },
  { id: "ann", name: null, orgId: "acme", roles: [], anonymous: true }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

const orgs: Readonly<Record<string, string>> = { "inv-1": "acme", "inv-2": "acme", "inv-globex": "globex" }

export const subjects = {
  invoice: {
    getOrgId: ({ subjectId }) => orgs[subjectId] ?? null,
    canView: ({ actor, subjectId }) => actor.orgId !== null && actor.orgId === orgs[subjectId]
  },
  page: { publicRead: true, canView: () => true, getOrgId: () => null }
} satisfies Record<string, SubjectDefinition>

/** Rooms that send everything, and that a share lets someone into when the app said so on it. */
export const presenceSubjects = {
  invoice: {
    canJoinWhenShared: ({ share }) => share.metadata?.canSeeTeam === true,
    sends: { userIds: true, typing: true, cursors: true, textSelections: true },
    metadata: z.object({ selectedRows: z.array(z.string()), activeField: z.string().nullable() })
  },
  page: { canJoin: ({ actor }) => actor.roles.includes("admin") }
} satisfies PresenceSubjects

export const invoice = { subjectType: "invoice", subjectId: "inv-1" } as const

/** Something shared on a record, as a test request's header lists it. */
export interface TestShare extends Partial<Share> {
  subjectType?: string | undefined
  subjectId: string
}

const shares = defineFeature({
  id: "shares",
  grants: {
    getShares: (checks) =>
      checks.map(({ subjectType, subjectId, request }) =>
        (JSON.parse(request.headers.get("x-shares") ?? "[]") as TestShare[]).flatMap((shared) =>
          (shared.subjectType ?? "invoice") === subjectType && shared.subjectId === subjectId
            ? [{ metadata: shared.metadata ?? null, person: shared.person ?? null }]
            : []
        )
      )
  }
})

/** Who's at a browser: a user, or a visitor with what's shared with them and a hex digit that tells guests apart. */
export interface Visitor {
  userId?: UserId | undefined
  shares?: readonly TestShare[] | undefined
  guest?: string | undefined
}

/** A share that lets its visitor into the invoice's room. */
export const teamShare: TestShare = { subjectId: "inv-1", metadata: { canSeeTeam: true } }

/** What a browser with an open connection has seen, and what it can do. */
export interface Page {
  /** Everything the room sent, the oldest first. */
  messages: RoomMessage[]
  /** Everyone in the room as this page knows them, by id. */
  people: Map<string, PersonState>
  me(): PersonState
  others(): PersonState[]
  send(message: PageMessage | string): void
  ping(): void
  close(): void
  /** The code the connection closed with, or `null` while it's open. */
  closedWith(): number | null
}

/** Creates the app. `rules` changes how presence works on invoices, and `options` the feature's own options. */
export function setup(
  rules: Partial<PresenceSubjects["invoice"]> = {},
  options: Partial<PresenceOptions> = {},
  appSubjects: Record<string, SubjectDefinition> = {},
  { telemetry }: { telemetry?: Telemetry } = {}
) {
  const live = localPresence()
  const errors: unknown[] = []
  const feature = presence({
    adapter: live,
    subjects: { ...presenceSubjects, invoice: { ...presenceSubjects.invoice, ...rules } } as typeof presenceSubjects,
    ...options
  })
  const { app, identity } = createTestApp({
    subjects: { ...subjects, ...appSubjects },
    features: [feature, shares],
    users,
    telemetry,
    onError: (error) => void errors.push(error)
  })

  const headersOf = ({ userId, shares: shared = [], guest }: Visitor): Record<string, string> => ({
    "x-shares": JSON.stringify(shared),
    ...(userId ? identity.headers(userId) : {}),
    ...(guest === undefined ? {} : { cookie: `better-apps-guest=${guest.repeat(64)}` })
  })
  const ask = async (visitor: Visitor, input: object = {}) => {
    const { subjectType, subjectId, ...body } = { ...invoice, ...input }
    return app.handler(
      new Request(`https://app.test/api/apps/presence/subjects/${subjectType}/${subjectId}/tickets`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headersOf(visitor) },
        body: JSON.stringify(body)
      })
    )
  }
  /** Asks to join, and returns the code the app refused with, or `null` when it didn't. */
  const refusal = async (visitor: Visitor, input: object = {}): Promise<string | null> => {
    const response = await ask(visitor, input)
    const body = (await response.json()) as { error?: { code: string } }
    return body.error?.code ?? null
  }
  const connect = async (visitor: Visitor, input: object = {}) => {
    const response = await ask(visitor, input)
    if (!response.ok) {
      throw new Error(await response.text())
    }
    return (await response.json()) as ConnectResult
  }

  /** Opens a connection with a ticket, and keeps up with the room as a page does. */
  const open = async ({ url, ticket }: ConnectResult): Promise<Page> => {
    const socket = new live.WebSocket(url, ["better-apps-presence", `ticket.${ticket}`])
    const messages: RoomMessage[] = []
    const people = new Map<string, PersonState>()
    let me = ""
    let code: number | null = null
    socket.addEventListener("message", (event) => {
      const { data } = event as unknown as { data: string }
      if (data === "pong") {
        return
      }
      const message = JSON.parse(data) as RoomMessage
      messages.push(message)
      if (message.welcome) {
        me = message.welcome.me.id
        people.clear()
      }
      for (const person of message.people ?? []) {
        people.set(person.id, person)
      }
      for (const { typing: _typing, ...change } of message.changes ?? []) {
        people.set(change.id, { ...(people.get(change.id) as PersonState), ...change })
      }
      for (const id of message.left ?? []) {
        people.delete(id)
      }
    })
    socket.addEventListener("close", (event) => void (code = (event as unknown as { code: number }).code))
    await Promise.resolve()
    return {
      messages,
      people,
      me: () => people.get(me) as PersonState,
      others: () => [...people.values()].filter(({ id }) => id !== me),
      send: (message) => socket.send(typeof message === "string" ? message : JSON.stringify(message)),
      ping: () => socket.send("ping"),
      close: () => socket.close(),
      closedWith: () => code
    }
  }
  const enter = async (visitor: Visitor, input: object = {}) => open(await connect(visitor, input))

  return { app, identity, live, errors, api: app.api.presence, ask, refusal, connect, open, enter, headersOf }
}
