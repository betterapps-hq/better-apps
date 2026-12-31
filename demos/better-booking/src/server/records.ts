// What links and files ask about event types, classes and bookings, and the addresses those get. Scheduling has the
// answers.
import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { deburr, kebabCase } from "@buildkitgg/typescript-utils"
import type { ApiCallOptions, BetterApp, SubjectRef } from "better-apps"
import { handoutsType } from "../files/handoutsType"
import { everyPage } from "./everyPage"
import type { createFeatures, RecordRules } from "./features"
import { isHidden } from "./orNotFound"
import type { FreeSlug } from "./schedulingRules"

/** The app with all of its features. */
export type BookingApp = BetterApp<ReturnType<typeof createFeatures>["features"]>

export interface RecordOptions {
  /** The app, once it's made: it takes these rules to make it. */
  readApp: () => Promise<BookingApp>
  /** Where an organization's booking pages are. */
  siteOf: (orgId: string) => Promise<string>
}

export function createRecords({ readApp, siteOf }: RecordOptions): { records: RecordRules; freeSlug: FreeSlug } {
  /** An event type, a class or a booking, as scheduling shows it to someone, or `null` when they can't see it. */
  async function readRecord({ subjectType, subjectId }: SubjectRef, options?: ApiCallOptions) {
    const { scheduling } = (await readApp()).api
    try {
      if (subjectType === schedulingSubjectTypes.eventType) {
        const { eventType, viewer } = await scheduling.getEventType({ eventTypeId: subjectId }, options)
        return { orgId: eventType.orgId, path: `/${eventType.metadata.slug}`, viewer }
      }
      if (subjectType === schedulingSubjectTypes.series || subjectType === handoutsType) {
        const { series, viewer } = await scheduling.getSeries({ seriesId: subjectId }, options)
        return { orgId: series.orgId, path: `/${series.metadata?.slug}`, viewer }
      }
      const { booking, viewer } = await scheduling.getBooking({ bookingId: subjectId }, options)
      return { orgId: booking.orgId, path: `/bookings/${subjectId}`, viewer, guestId: booking.userId }
    } catch (error) {
      if (isHidden(error)) {
        return null
      }
      throw error
    }
  }

  /** Which of some addresses an organization's event types and classes have already. */
  async function usedSlugs(orgId: string, slugs: string[]): Promise<Set<string>> {
    const { scheduling } = (await readApp()).api
    const [current, archived, classes] = await Promise.all([
      everyPage((cursor) => scheduling.listEventTypes({ orgId, limit: 100, cursor })),
      everyPage((cursor) => scheduling.listEventTypes({ orgId, limit: 100, cursor, isArchived: true })),
      scheduling.listSeries({
        orgId,
        metadata: { slug: slugs },
        limit: 100,
        from: new Date(0),
        status: ["scheduled", "cancelled"]
      })
    ])
    return new Set([
      ...[...current, ...archived].flatMap(({ eventTypes }) => eventTypes.map(({ metadata }) => metadata.slug)),
      ...classes.series.flatMap(({ metadata }) => metadata?.slug ?? [])
    ])
  }

  return {
    records: {
      orgOf: async ({ subjectType, subjectId }) => {
        const type = subjectType === handoutsType ? schedulingSubjectTypes.series : subjectType
        return (await readApp()).subjects.getOrgId({ subjectType: type, subjectId })
      },
      canManage: async ({ actor, ...ref }) => (await readRecord(ref, { actor }))?.viewer.canManage ?? false,
      isGuest: async ({ actor, ...ref }) => (await readRecord(ref, { actor }))?.guestId === actor.userId,
      urlOf: async (ref) => {
        const found = await readRecord(ref)
        if (!found?.orgId) {
          return "/"
        }
        const url = `${await siteOf(found.orgId)}${found.path}`
        if (ref.subjectType !== schedulingSubjectTypes.booking) {
          return url
        }
        // Whoever opens the link in a guest's email acts for that guest, by the key scheduling gave their booking.
        const { keys } = await (await readApp()).api.scheduling.getBookingKeys({ bookingIds: [ref.subjectId] })
        return `${url}#key=${keys[ref.subjectId]}`
      }
    },
    /** An address for something from its title, such as `piano-lesson`, with a number when the organization has that one. */
    freeSlug: async (orgId, title) => {
      const base = kebabCase(deburr(title)).slice(0, 60) || "booking"
      const slugs = Array.from({ length: 50 }, (_, index) => (index ? `${base}-${index + 1}` : base))
      // "bookings" is where a guest's own bookings are.
      const used = (await usedSlugs(orgId, slugs)).add("bookings")
      return slugs.find((slug) => !used.has(slug)) ?? `${base}-${crypto.randomUUID().slice(0, 8)}`
    }
  }
}
