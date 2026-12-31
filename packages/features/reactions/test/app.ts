// A test app with reactions on invoices, where each invoice belongs to an organization and may be locked, and on public
// pages anyone can read. A `feed` feature records every reactions event it's delivered, and what it hears of those that
// say which organization they're about. A `shares` feature lets a request see the invoices its `x-share` header lists,
// the way a share link does.
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import {
  defineFeature,
  type BetterAppsEvent,
  type EventHandler,
  type OrgEvent,
  type SubjectDefinition
} from "better-apps"
import { reactionEvents, reactions, type ReactionsOptions } from "../src/index.js"

export const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme", roles: ["admin"] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] },
  { id: "cy", name: "Cy Clerk", orgId: "acme", roles: [] },
  { id: "gus", name: "Gus Globex", orgId: "globex", roles: ["admin"] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

export const invoices = new Map<string, { orgId: string; locked?: boolean; confidential?: boolean }>([
  ["inv-1", { orgId: "acme" }],
  ["inv-2", { orgId: "acme" }],
  // Only some people at Acme may know of it, so what happens to it isn't for everyone there.
  ["inv-salaries", { orgId: "acme", confidential: true }],
  ["inv-locked", { orgId: "acme", locked: true }],
  ["inv-globex", { orgId: "globex" }]
])

const orgOfInvoice = (subjectId: string) => invoices.get(subjectId)?.orgId ?? null

/** A public page of Acme's. Every other page is outside organizations. */
export const acmePage = { subjectType: "page", subjectId: "/acme" } as const

export const subjects = {
  invoice: {
    getOrgId: ({ subjectId }) => orgOfInvoice(subjectId),
    canView: ({ actor, subjectId }) => actor.orgId !== null && actor.orgId === orgOfInvoice(subjectId),
    isRestricted: ({ subjectId }) => invoices.get(subjectId)?.confidential === true
  },
  page: {
    publicRead: true,
    canView: () => true,
    getOrgId: ({ subjectId }) => (subjectId === acmePage.subjectId ? "acme" : null)
  }
} satisfies Record<string, SubjectDefinition>

export const options = {
  subjects: {
    invoice: { canReact: ({ subjectId }) => invoices.get(subjectId)?.locked !== true },
    page: {}
  }
} satisfies ReactionsOptions

/** A request carrying a grant to see the given invoices, such as one a share link's visitor makes. */
export function sharing(...invoiceIds: string[]): Request {
  return new Request("https://app.test/", { headers: { "x-share": invoiceIds.join(",") } })
}

const shares = defineFeature({
  id: "shares",
  grants: {
    getShares: (checks) =>
      checks.map(({ subjectType, subjectId, request }) =>
        subjectType === "invoice" && (request.headers.get("x-share") ?? "").split(",").includes(subjectId)
          ? [{ metadata: null, person: null }]
          : []
      )
  }
})

/** Creates the app. `extra` changes the reactions options. */
export function setup(extra: Partial<ReactionsOptions> = {}) {
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const feed = defineFeature({
    id: "feed",
    on: { reactions: Object.fromEntries(Object.keys(reactionEvents).map((type) => [type, record])) },
    onAny: {
      wants: async (events) => events.map(() => true),
      handle: (event) => void heard.push(event)
    }
  })
  const feature = reactions({ ...options, ...extra } as typeof options)
  const { app, database, identity } = createTestApp({ subjects, features: [feature, feed, shares], users })
  const as = (userId: UserId) => ({ actor: identity.actor(userId) })
  const send = (method: string, path: string, userId?: UserId) =>
    app.handler(
      new Request(`https://app.test/api/apps/reactions${path}`, {
        method,
        headers: userId ? identity.headers(userId) : {}
      })
    )
  const events = (type?: string) => delivered.filter((event) => type === undefined || event.type === type)
  return { app, feature, database, identity, api: app.api.reactions, as, send, events, heard }
}

/** Expects a call to fail with a reactions error code. */
export async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error(`Expected ${code}, but the call succeeded.`)
    },
    (caught: unknown) => caught
  )
  if ((error as { code?: unknown }).code !== code) {
    throw new Error(`Expected ${code}, got ${String((error as { code?: unknown }).code ?? error)}`)
  }
}
