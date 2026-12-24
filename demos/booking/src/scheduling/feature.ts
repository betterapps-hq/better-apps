// The feature part of the scheduling stand-in: the names other features know its records by. `@better-apps/scheduling`
// declares the same ones, so links and files carry on when it takes over.
import { defineFeature, type SubjectArgs, type SubjectRef } from "better-apps"

/** What links and files can be on. */
export const subjectTypes = {
  eventType: "scheduling.eventType",
  class: "scheduling.series",
  booking: "scheduling.booking"
} as const

/** What the feature needs to know about the app's records. */
export interface SchedulingRecords {
  /** The organization a record belongs to, or `null` when there's no such record. */
  orgOf(ref: SubjectRef): Promise<string | null>
  /** Whether someone signed in can see it: the organization's people, and a booking's guest. */
  canView(args: SubjectArgs): Promise<boolean>
  /** Whether they can change it: whoever hosts it, or runs the organization. */
  canEdit(args: SubjectArgs): Promise<boolean>
  /** Whether they can make short links to it: anyone in the organization. */
  canShare(args: SubjectArgs): Promise<boolean>
  /** Whether they can add files to a booking. */
  canAddFiles(args: SubjectArgs): Promise<boolean>
  /** Where its page is. */
  urlOf(ref: SubjectRef): Promise<string>
}

/** Declares the records that links and files go on. Event types and classes are public, and bookings aren't. */
export function schedulingStandIn({ orgOf, canView }: SchedulingRecords) {
  const isPublic = { canView: () => true, publicRead: true, getOrgId: orgOf }
  return defineFeature({
    id: "scheduling",
    subjects: {
      [subjectTypes.eventType]: isPublic,
      [subjectTypes.class]: { canView, getOrgId: orgOf },
      [subjectTypes.booking]: { canView, getOrgId: orgOf }
    }
  })
}
