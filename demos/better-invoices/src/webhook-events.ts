/**
 * The events an organization can have sent to its own systems, and when each happens. The features have many more, for
 * the app's own use.
 */
export const webhookEvents = {
  "invoice.sent": "An invoice is marked as sent",
  "invoice.overdue": "An invoice is marked as overdue",
  "invoice.paid": "An invoice is paid",
  "invoice.unpaid": "A payment is removed from an invoice",
  "invoice.reopened": "An invoice goes back to drafts",
  "run.started": "Someone asks for approval",
  "run.approved": "An invoice is approved",
  "run.rejected": "An invoice is rejected",
  "thread.created": "Someone starts a conversation",
  "comment.created": "Someone writes a comment",
  "attachment.added": "A file is added"
} as const

/** Whether an event is one of them. */
export const isWebhookEvent = (type: string): type is keyof typeof webhookEvents => Object.hasOwn(webhookEvents, type)

/** When an event happens, in words. A test without an event has a name of its own. */
export const describeEvent = (type: string): string => (isWebhookEvent(type) ? webhookEvents[type] : "A test")
