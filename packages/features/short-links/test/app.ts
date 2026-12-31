// A test app whose links point to invoices, each in an organization, to documents outside any, which only the people
// listed see and can share unless locked, and to pages anyone signed in can see. Admins and Bob may let people see an
// invoice through a link, and a document's viewers may unless it isn't shareable. Nobody shares pages. Links can go to
// any web address. A `feed` feature records every short links event it's delivered, and what it hears of those that say
// which organization they're about.
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import {
  defineFeature,
  type BetterAppsEvent,
  type ErrorContext,
  type EventHandler,
  type OrgEvent,
  type SubjectDefinition
} from "better-apps"
import { z } from "zod"
import { linkModel, shortLinkEvents, shortLinks, type ShortLinksOptions } from "../src/index.js"

export const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme", roles: ["admin"] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] },
  { id: "cy", name: "Cy Clerk", orgId: "acme", roles: [] },
  { id: "gus", name: "Gus Globex", orgId: "globex", roles: ["admin"] },
  { id: "solo", name: "Solo Sole", orgId: null, roles: [] },
  // Clients, outside every organization. Uma signed up with Sam's address, which nobody has checked.
  { id: "sam", name: "Sam Reyes", email: "Sam@Client.example", emailVerified: true, orgId: null, roles: [] },
  { id: "uma", name: "Uma Unchecked", email: "sam@client.example", emailVerified: false, orgId: null, roles: [] },
  { id: "anon", name: null, orgId: null, roles: [], anonymous: true }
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

export const documents = new Map<string, { viewers: readonly string[]; shareable?: boolean; locked?: boolean }>([
  ["doc-1", { viewers: ["solo"] }]
])

const orgOfInvoice = (subjectId: string) => invoices.get(subjectId)?.orgId ?? null

export const subjects = {
  invoice: {
    getOrgId: ({ subjectId }) => orgOfInvoice(subjectId),
    canView: ({ actor, subjectId }) => actor.orgId !== null && actor.orgId === orgOfInvoice(subjectId),
    isRestricted: ({ subjectId }) => invoices.get(subjectId)?.confidential === true
  },
  document: {
    canView: ({ actor, subjectId }) => documents.get(subjectId)?.viewers.includes(actor.userId) === true,
    getOrgId: () => null
  },
  page: { canView: () => true, getOrgId: () => null }
} satisfies Record<string, SubjectDefinition>

export const options = {
  subjects: {
    invoice: {
      url: ({ subjectId }) => `/invoices/${subjectId}`,
      canShare: ({ actor, subjectId, link }) =>
        invoices.get(subjectId)?.locked !== true &&
        (!link.grantsView || actor.roles.includes("admin") || actor.userId === "bob"),
      metadata: z.object({ canComment: z.boolean() })
    },
    document: {
      url: ({ subjectId }) => `/documents/${subjectId}`,
      canShare: ({ subjectId, link }) => {
        const document = documents.get(subjectId)
        return document?.locked !== true && (!link.grantsView || document?.shareable !== false)
      }
    },
    page: { url: ({ subjectId }) => `https://docs.test/pages/${subjectId}` }
  },
  validateUrl: () => true,
  canManage: ({ actor }) => actor.roles.includes("admin") || actor.userId === "bob"
} satisfies ShortLinksOptions

/** Creates the app. `extra` changes the short links options. */
export function setup(extra: Partial<ShortLinksOptions> = {}) {
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const feed = defineFeature({
    id: "feed",
    on: { shortLinks: Object.fromEntries(Object.keys(shortLinkEvents).map((type) => [type, record])) },
    onAny: {
      wants: async (events) => events.map(() => true),
      handle: (event) => void heard.push(event)
    }
  })
  const feature = shortLinks({ ...options, ...extra } as typeof options)
  // What went to the app's onError.
  const errors: { error: unknown; context: ErrorContext }[] = []
  const { app, database, identity } = createTestApp({
    subjects,
    features: [feature, feed],
    users,
    onError: (error, context) => void errors.push({ error, context })
  })
  const as = (userId: UserId) => ({ actor: identity.actor(userId) })
  /** Calls short links over HTTP, at a path below their address, as someone signed in or as nobody. */
  const send = (method: string, path: string, body?: unknown, userId?: UserId) =>
    app.handler(
      new Request(`https://app.test/api/apps/short-links${path}`, {
        method,
        headers: { "content-type": "application/json", ...(userId ? identity.headers(userId) : {}) },
        body: body === undefined ? null : JSON.stringify(body)
      })
    )
  /** Opens a link the way a browser does, with the cookie it holds. */
  const open = (code: string, { cookie, method = "GET" }: { cookie?: string; method?: string } = {}) => {
    const kept: Promise<unknown>[] = []
    const response = app.handler(
      new Request(`https://app.test/s/${code}`, { method, headers: cookie ? { cookie } : {} }),
      { waitUntil: (promise) => kept.push(promise) }
    )
    return { response, kept }
  }
  const events = (type?: string) => delivered.filter((event) => type === undefined || event.type === type)
  return { app, feature, database, identity, api: app.api.shortLinks, as, send, open, events, heard, errors }
}

/** Makes a link run out a second ago. */
export async function expire({ db }: ReturnType<typeof setup>["app"], code: string): Promise<void> {
  const update = { expiresAt: new Date(Date.now() - 1000) }
  await db.update({ model: linkModel, where: [{ field: "code", value: code }], update })
}

/** Expects a call to fail with an error code. */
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

/** The links cookie a response sets, as a browser would send it back. */
export function cookieOf(response: Response): string {
  return cookiesOf(response).find((cookie) => cookie.startsWith("better-apps-links=")) ?? ""
}

/** Every cookie a response sets, as a browser would send them back. */
export function cookiesOf(response: Response): string[] {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "")
}
