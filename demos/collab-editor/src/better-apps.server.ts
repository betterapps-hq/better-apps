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
import { links, people, visitorHeader } from "./demo"
import { letterOf } from "./letters"
import { roomRules } from "./room-rules"
import { ownRooms, roomsAppAt } from "./text/rooms"
import { letterTexts, roomPath } from "./text/text-feature"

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
  letter: {
    getOrgId: ({ subjectId }) => (letterOf(subjectId) ? orgId : null),
    canView: ({ actor, subjectId }) => actor.orgId === orgId && letterOf(subjectId) !== undefined
  }
} satisfies Record<string, SubjectDefinition>

/** The demo's links, in place of a feature that makes them, such as short links. */
const demoLinks = defineFeature({
  id: "demo-links",
  grants: {
    getShares: (checks) =>
      checks.map(({ request, subjectId }) =>
        links
          .filter(({ id }) => letterOf(subjectId) && id === request.headers.get(visitorHeader))
          .map(({ canWrite }) => ({ metadata: { canWrite }, person: null }))
      )
  }
})

/** Who joins a letter's room. The same rules let a page open its text, so whoever writes can be seen. */
const letterRules = {
  ...roomRules.letter,
  canJoinWhenShared: ({ share }) => share.metadata?.canWrite === true
} satisfies PresenceSubjects[string]

/** Rooms run in this app, unless it's given the address of an app that has them. */
const { PRESENCE_ROOMS_URL: url, PRESENCE_SECRET: secret } = env

export const app = createBetterApps({
  // Nothing here has a table.
  database: () => ({ id: "none", options: {} }) as unknown as DatabaseAdapter,
  identity,
  subjects,
  features: [
    presence({
      adapter: url ? remotePresence({ url, secret }) : cloudflarePresence(),
      subjects: { letter: letterRules }
    }),
    letterTexts({ rooms: url ? roomsAppAt(url, secret) : ownRooms(roomPath), rules: letterRules }),
    demoLinks
  ]
})

export type App = typeof app

export const { api, handlers } = createStartBindings(app)
