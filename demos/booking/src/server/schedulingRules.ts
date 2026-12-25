// How Better Booking sets up the scheduling feature: what it keeps with each record, and who does what.
import { scheduling } from "@better-apps/scheduling"
import type { Actor } from "better-apps"
import { z } from "zod"
import { rangesPerDay } from "../lib/schedulingLimits.ts"

/**
 * What an event type or a class keeps for the app. The `slug` is the last part of its booking page's address, which the
 * server gives it. The `place` is where it happens, for anyone who can see it, since scheduling shows a `location` only
 * to people with a place in it.
 */
const page = { slug: z.string().max(80).default(""), place: z.string().trim().max(120) }

const eventTypeData = z.object({ ...page, canAddFiles: z.boolean().default(false) })
const eventData = z.object({ ...page, question: z.string().trim().max(200).default("") })

/** What comes with a booking: an answer to the class's question, and the short link that led there. */
const bookingFields = z.object({
  answer: z.string().trim().max(500).optional(),
  via: z.string().max(64).optional()
})

/** Whether someone runs the organization they're in. */
export const isManager = (actor: Pick<Actor, "roles">) =>
  actor.roles.some((role) => role === "owner" || role === "admin")

/** Makes an address for something from its title that nothing else in the organization has. */
export type FreeSlug = (orgId: string, title: string) => Promise<string>

/** Calls, classes, bookings and hours. Owners and admins run all of it, and everyone else what they host. */
export function bookingScheduling(freeSlug: FreeSlug) {
  return scheduling({
    data: { eventType: eventTypeData, event: eventData },
    additionalFields: bookingFields,
    limits: { rangesPerDay },
    canManage: ({ actor, hosts }) =>
      isManager(actor) || (!actor.anonymous && hosts.length === 1 && hosts[0] === actor.userId),
    // It's only asked about the organization's own people, who all see the whole calendar.
    canViewBooking: () => true,
    // A link that opens a private event type is there to book it with.
    canBookWhenShared: () => true,
    canViewSchedules: ({ actor }) => actor.orgId !== null,
    canManageSchedules: ({ actor, userId }) => actor.userId === userId || isManager(actor),
    hooks: {
      before: {
        createEventType: async ({ input, actor }) => {
          const orgId = input.orgId ?? actor?.orgId
          return input.data && orgId
            ? { ...input, data: { ...input.data, slug: await freeSlug(orgId, input.title) } }
            : input
        },
        createEvent: async ({ input, actor }) => {
          const orgId = input.orgId ?? actor?.orgId
          return input.data && orgId
            ? { ...input, data: { ...input.data, slug: await freeSlug(orgId, input.title) } }
            : input
        },
        // An address stays when the name changes, so links to it keep working.
        updateEventType: ({ input, eventType }) =>
          input.data ? { ...input, data: { ...input.data, slug: eventType.data.slug } } : input,
        updateSeries: ({ input, series }) =>
          input.data && series.data ? { ...input, data: { ...input.data, slug: series.data.slug } } : input
      }
    }
  })
}
