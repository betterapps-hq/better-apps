// How Better Booking sets up the scheduling feature: what it keeps with each record, and who does what.
import { scheduling } from "@better-apps/scheduling"
import { isOrgAdmin } from "better-apps"
import { z } from "zod"

/** The last part of the address of a booking page, which the server gives it. */
const slug = z.string().max(80).default("")

/** What an event type keeps for the app, and what a class does. */
const eventTypeMetadata = z.object({ slug, canAddFiles: z.boolean().default(false) })
const eventMetadata = z.object({ slug, question: z.string().trim().max(200).default("") })

/** What comes with a booking: an answer to the class's question, and the short link that led there. */
const bookingFields = z.object({
  answer: z.string().trim().max(500).optional(),
  via: z.string().max(64).optional()
})

/** Whether someone runs the organization they're in. */
export const isManager = isOrgAdmin

/** Makes an address for something from its title that nothing else in the organization has. */
export type FreeSlug = (orgId: string, title: string) => Promise<string>

/** Calls, classes, bookings and hours. Owners and admins run all of it, and everyone else what they host. */
export function bookingScheduling(freeSlug: FreeSlug) {
  return scheduling({
    metadata: { eventType: eventTypeMetadata, event: eventMetadata },
    additionalFields: bookingFields,
    canManage: ({ actor, hosts }) =>
      isManager(actor) || (!actor.anonymous && hosts.length === 1 && hosts[0] === actor.userId),
    // Everyone in the organization sees who booked a lesson or a call. Who's in a class is for its host, and for whoever
    // runs the organization.
    canViewBooking: ({ actor }) => isManager(actor) || { hasEventType: true },
    // A link that opens a private event type is there to book it with.
    canBookWhenShared: () => true,
    canViewSchedules: ({ actor }) => actor.orgId !== null,
    canManageSchedules: ({ actor, userId }) => actor.userId === userId || isManager(actor),
    hooks: {
      before: {
        createEventType: async ({ input, actor }) => {
          const orgId = input.orgId ?? actor?.orgId
          return input.metadata && orgId
            ? { ...input, metadata: { ...input.metadata, slug: await freeSlug(orgId, input.title) } }
            : input
        },
        createEvent: async ({ input, actor }) => {
          const orgId = input.orgId ?? actor?.orgId
          return input.metadata && orgId
            ? { ...input, metadata: { ...input.metadata, slug: await freeSlug(orgId, input.title) } }
            : input
        },
        // An address stays when the name changes, so links to it keep working.
        updateEventType: ({ input, eventType }) =>
          input.metadata ? { ...input, metadata: { ...input.metadata, slug: eventType.metadata.slug } } : input,
        updateSeries: ({ input, series }) =>
          input.metadata && series.metadata
            ? { ...input, metadata: { ...input.metadata, slug: series.metadata.slug } }
            : input
      }
    }
  })
}
