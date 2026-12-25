/** The subject types for scheduling's own records, so other features can attach to one, such as comments on a booking. */
export const schedulingSubjectTypes = {
  eventType: "scheduling.eventType",
  event: "scheduling.event",
  series: "scheduling.series",
  booking: "scheduling.booking"
} as const
