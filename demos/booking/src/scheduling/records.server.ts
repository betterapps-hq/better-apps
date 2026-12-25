import { organization } from "@schema"
import type { Actor } from "better-apps"
import { db, eq } from "void/db"
import { isManager } from "../server/features"
import { linkAddress } from "../server/linkAddress"
import { subjectTypes, type SchedulingRecords } from "./feature"
import { findRecord } from "./store.server"
import type { StandInRecord } from "./types"

/** Whether someone can change a record: whoever hosts it, or runs its organization. */
export function canEditRecord(actor: Actor, orgId: string, data: StandInRecord): boolean {
  if (actor.anonymous || actor.orgId !== orgId) {
    return false
  }
  return (
    isManager(actor) ||
    (data.kind === "class" && data.hostId === actor.userId) ||
    (data.kind === "booking" && data.hostIds.includes(actor.userId))
  )
}

const isGuest = (actor: Actor, data: StandInRecord) => data.kind === "booking" && data.userIds.includes(actor.userId)

/** Whether someone booked a seat in a class that they still have. */
async function isInClass(actor: Actor, orgId: string, classId: string): Promise<boolean> {
  const { loadStudio } = await import("./store.server")
  const { bookings } = await loadStudio(orgId)
  return bookings.some(
    (booking) =>
      booking.itemId === classId &&
      isGuest(actor, booking) &&
      booking.dates.some(({ status }) => status === "confirmed")
  )
}

/** The address of a page of an organization's: on its own domain when one is ready, and under the app's otherwise. */
export async function pageUrl(orgId: string, path: string): Promise<string> {
  const { linkHosts } = await import("../server/app.server")
  const { appUrl } = await import("../server/url")
  const origin = await linkHosts.hosts.origin({ orgId })
  if (origin) {
    return `${origin}${path}`
  }
  const [found] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, orgId))
  return `${appUrl.origin}/book/${found?.slug ?? orgId}${path}`
}

/** Where an organization's links open: on its own domain when one is ready, and on the app's address for links otherwise. */
export async function linksUrl(orgId: string): Promise<string> {
  const { linkHosts } = await import("../server/app.server")
  const { appUrl } = await import("../server/url")
  return (await linkHosts.hosts.origin({ orgId })) ?? linkAddress(appUrl).baseUrl
}

/** What links and files ask about event types, classes and bookings. */
export const records: SchedulingRecords = {
  orgOf: async ({ subjectId }) => (await findRecord(subjectId))?.orgId ?? null,
  canView: async ({ actor, subjectId }) => {
    const found = await findRecord(subjectId)
    if (!found) {
      return false
    }
    const { orgId, data } = found
    if ((!actor.anonymous && actor.orgId === orgId) || isGuest(actor, data)) {
      return true
    }
    return data.kind === "class" && isInClass(actor, orgId, data.id)
  },
  canEdit: async ({ actor, subjectId }) => {
    const found = await findRecord(subjectId)
    return found !== null && canEditRecord(actor, found.orgId, found.data)
  },
  canShare: async ({ actor, subjectId }) => {
    const found = await findRecord(subjectId)
    return found !== null && !actor.anonymous && actor.orgId === found.orgId
  },
  canAddFiles: async ({ actor, subjectId }) => {
    const found = await findRecord(subjectId)
    return found !== null && (isGuest(actor, found.data) || canEditRecord(actor, found.orgId, found.data))
  },
  urlOf: async ({ subjectType, subjectId }) => {
    const found = await findRecord(subjectId)
    if (!found) {
      return "/"
    }
    const { orgId, data } = found
    const path = subjectType === subjectTypes.booking || !("slug" in data) ? `/bookings/${subjectId}` : `/${data.slug}`
    return pageUrl(orgId, path)
  }
}
