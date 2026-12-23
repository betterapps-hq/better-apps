import { presence, type PresenceSubjects } from "@better-apps/presence"
import { cloudflarePresence, remotePresence } from "@better-apps/presence-cloudflare"
import { createStartBindings } from "@better-apps/tanstack-start"
import {
  createBetterApps,
  defineFeature,
  type Actor,
  type DatabaseAdapter,
  type Identity,
  type SubjectDefinition
} from "better-apps"
import env from "../env"
import { invoices, links, people, visitorHeader } from "./demo"
import { roomRules } from "./room-rules"

const orgId = "demo"
const actorOf = (userId: string): Actor => ({ userId, orgId, roles: [] })
const isPerson = (id: string | null) => people.some((person) => person.id === id)

/** Believes whoever a page says it's for, which only a demo without anything private can do. */
const identity: Identity = {
  getActor: async (request) => {
    const id = request.headers.get(visitorHeader)
    return id !== null && isPerson(id) ? actorOf(id) : null
  },
  getActorsFor: async (ids, org) => (org === orgId ? ids.filter(isPerson).map(actorOf) : []),
  getUsers: async (ids) => people.filter(({ id }) => ids.includes(id))
}

const subjects = {
  invoice: {
    getOrgId: ({ subjectId }) => (invoices.some(({ id }) => id === subjectId) ? orgId : null),
    canView: ({ actor, subjectId }) => actor.orgId === orgId && invoices.some(({ id }) => id === subjectId)
  }
} satisfies Record<string, SubjectDefinition>

/** The demo's links, in place of a feature that makes them, such as short links. */
const demoLinks = defineFeature({
  id: "demo-links",
  grants: {
    getShares: (checks) =>
      checks.map(({ request }) =>
        links
          .filter(({ id }) => id === request.headers.get(visitorHeader))
          .map(({ canSeeTeam }) => ({ metadata: { canSeeTeam }, person: null }))
      )
  }
})

const presenceSubjects = {
  invoice: { ...roomRules.invoice, canJoinWhenShared: ({ share }) => share.metadata?.canSeeTeam === true }
} satisfies PresenceSubjects

export const app = createBetterApps({
  // Nothing here has a table.
  database: () => ({ id: "none", options: {} }) as unknown as DatabaseAdapter,
  identity,
  subjects,
  features: [
    presence({
      adapter: env.PRESENCE_ROOMS_URL
        ? remotePresence({ url: env.PRESENCE_ROOMS_URL, secret: () => env.PRESENCE_SECRET })
        : cloudflarePresence(),
      subjects: presenceSubjects
    }),
    demoLinks
  ]
})

export type App = typeof app

export const { api, handlers } = createStartBindings(app)
