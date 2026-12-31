import { elementAnchor } from "@better-apps/anchors"
// A test app with comments on invoices, where each invoice belongs to an organization and may be locked, and on public
// pages anyone can read. An `audit` feature records every comments event it's delivered, and what it hears of those that
// say which organization they're about. A `shares` feature shares the records a request's `x-shares` header lists, the
// way the links its browser opened do.
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import {
  defineFeature,
  type BetterAppsEvent,
  type EventHandler,
  type OrgEvent,
  type Share,
  type SubjectDefinition
} from "better-apps"
import { commentEvents, comments, CommentsError, type CommentsOptions } from "../src/index.js"

export const users = [
  { id: "ada", name: "Ada Lovelace", email: "ada@acme.test", orgId: "acme", roles: ["admin"] },
  { id: "bob", name: "Bob Babbage", email: "bob@acme.test", orgId: "acme", roles: [] },
  { id: "sam", name: "Sam Staff", email: "sam@acme.test", orgId: "acme", roles: ["staff"] },
  { id: "gus", name: "Gus Globex", email: "gus@globex.test", orgId: "globex", roles: ["admin"] }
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

/** The app's subject types: invoices, seen within their organization, and public pages. */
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
    invoice: {
      canComment: ({ actor, subjectId }) =>
        actor.orgId === orgOfInvoice(subjectId) && invoices.get(subjectId)?.locked !== true,
      canModerate: ({ actor }) => actor.roles.includes("admin"),
      visibility: { staff: ({ actor }) => actor.roles.includes("staff") || actor.roles.includes("admin") }
    },
    page: {
      canComment: () => true
    }
  },
  anchors: [elementAnchor()],
  additionalFields: {
    thread: {
      priority: { type: ["low", "high"], required: false, index: true },
      label: { type: "string", required: false }
    },
    comment: { source: { type: "string", required: false } }
  }
} satisfies CommentsOptions

/** Options where a share lets its visitor comment on an invoice or a page when the app said so on it. */
export const whenShared = {
  subjects: {
    invoice: { ...options.subjects.invoice, canCommentWhenShared: ({ share }) => share.metadata?.canComment === true },
    page: { ...options.subjects.page, canCommentWhenShared: ({ share }) => share.metadata?.canComment === true }
  }
} satisfies Partial<CommentsOptions>

/** Something shared on a record, as a test request's header lists it. */
export interface TestShare extends Partial<Share> {
  subjectType?: UserSubject | undefined
  subjectId: string
}

type UserSubject = keyof typeof options.subjects

/** What a visitor's browser sends: what's shared with it, and the secret of one guest, made from a hex digit. */
export function visitorHeaders(shared: readonly TestShare[], guest?: string): Record<string, string> {
  return {
    "x-shares": JSON.stringify(shared),
    ...(guest === undefined ? {} : { cookie: `better-apps-guest=${guest.repeat(64)}` })
  }
}

/** A visitor's request, for server code that acts for them. */
export function visiting(shared: readonly TestShare[], guest?: string): Request {
  return new Request("https://app.test/", { headers: visitorHeaders(shared, guest) })
}

/** A request the given invoices are shared with, such as one a link's visitor makes. */
export function sharing(...invoiceIds: string[]): Request {
  return visiting(invoiceIds.map((subjectId) => ({ subjectId })))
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

/** Creates the app. `extra` changes the comments options, such as to add hooks, and `appSubjects` the app's subjects. */
export function setup(extra: Partial<CommentsOptions> = {}, appSubjects: Record<string, SubjectDefinition> = {}) {
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const audit = defineFeature({
    id: "audit",
    on: { comments: Object.fromEntries(Object.keys(commentEvents).map((type) => [type, record])) },
    onAny: {
      wants: async (events) => events.map(() => true),
      handle: (event) => void heard.push(event)
    }
  })
  const feature = comments({ ...options, ...extra } as typeof options)
  const { app, database, identity } = createTestApp({
    subjects: { ...subjects, ...appSubjects },
    features: [feature, audit, shares],
    users
  })
  const as = (userId: UserId) => ({ actor: identity.actor(userId) })
  /** Sends a request to an address below the feature's, as a browser or an API client would. */
  const send = (
    method: string,
    path: string,
    body?: unknown,
    userId?: UserId | null,
    headers: Record<string, string> = {}
  ) =>
    app.handler(
      new Request(`https://app.test/api/apps/comments${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(userId ? identity.headers(userId) : {}),
          ...headers
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    )
  const events = (type?: string) => delivered.filter((event) => type === undefined || event.type === type)
  const clearEvents = () => void delivered.splice(0)
  return { app, feature, database, identity, api: app.api.comments, as, send, events, clearEvents, heard }
}

/** Expects a call to fail with a comments error code. */
export async function expectCode(promise: Promise<unknown>, code: string): Promise<CommentsError> {
  const error = await promise.then(
    () => {
      throw new Error(`Expected ${code}, but the call succeeded.`)
    },
    (caught: unknown) => caught
  )
  if (!(error instanceof Error) || (error as { code?: unknown }).code !== code) {
    throw new Error(`Expected ${code}, got ${String((error as { code?: unknown }).code ?? error)}`)
  }
  return error as CommentsError
}
