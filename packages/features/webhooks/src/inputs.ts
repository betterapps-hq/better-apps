import { maxIdLength } from "better-apps"
import { z } from "zod"
import { largestPage } from "./limits.js"
import { longestUrl } from "./url.js"

/** The most events that a destination can name. With more, it takes all of them. */
const mostEvents = 200
/** The longest secret that somebody can paste, in characters. */
const longestSecret = 1000
/** The longest that an earlier secret can still count, in hours. */
const longestKept = 7 * 24
export const usuallyKeptHours = 24

const id = z.string().min(1).max(maxIdLength)
const url = z.string().trim().max(longestUrl, "Use an address of up to 2,048 characters.")
const queueType = z.string().min(1).max(100)
/** What its kind of queue asks for is checked by that kind. */
const queue = z.looseObject({ type: queueType })
const description = z.string().max(500)
const events = z
  .array(z.string().min(1).max(200))
  .min(1, "Choose at least one event.")
  .max(mostEvents, 'Choose up to 200 events, or ["*"] for all of them.')
  .refine((names) => names.length === 1 || !names.includes("*"), 'Use "*" on its own. It stands for all events.')
  .transform((names) => [...new Set(names)].sort())
const status = z.enum(["enabled", "paused", "disabled"])
const eventType = z.string().min(1).max(200)
/** A moment: a date, or ISO 8601 text with its offset over HTTP. */
const date = z.union(
  [z.date(), z.iso.datetime({ offset: true }).transform((text) => new Date(text))],
  'Send a date and time with its offset, such as "2026-12-28T09:00:00Z".'
)
// Its types come from the app's own schema, which leaves no room for a comment, so the spec's text is here.
const metadata = z.unknown().optional().describe("The app's own data, as its schema takes it.")
const scalar = z.union([z.string().max(1000), z.number(), z.boolean()])
/** What a list finds by the app's own data. An `undefined` in one is an error, so it never finds everything. */
const metadataFilter = z.record(
  // The name becomes part of a path in the database's own language, where these two mean something.
  z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^"\\]*$/, "Use a name without quotes and backslashes."),
  z.union([scalar.transform((value) => [value]), z.array(scalar).max(100)])
)
/** Whose destinations, when the app's own server says so. */
const whose = {
  orgId: id.nullish().meta({ serverOnly: true }),
  allOrgs: z.boolean().optional().meta({ serverOnly: true })
}
const page = {
  direction: z.enum(["asc", "desc"]).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.int().min(1).max(largestPage).optional()
}
/** Which part of a log of what was sent. */
const deliveryFilter = {
  status: z.array(z.enum(["pending", "delivered", "failed"])).optional(),
  from: date.optional(),
  to: date.optional(),
  ...page
}
/** The record that events are about. */
const subject = { subjectType: id, subjectId: id }
/** An event that's kept while the others about something are erased. */
const exceptEventId = id.optional()
const keepPreviousHours = z.number().min(0).max(longestKept).optional()
/** Which part of a log of what came in. */
const receivedFilter = {
  status: z.array(z.enum(["pending", "handled", "failed"])).optional(),
  from: date.optional(),
  to: date.optional(),
  ...page
}
const secret = z.string().trim().min(1, "Paste the secret.").max(longestSecret)
const changes = ["url", "queue", "events", "description", "metadata", "status"] as const

/** The checks for what each call takes. */
export const inputs = {
  nothing: z.strictObject({}).optional(),
  eventType: z.strictObject({ type: eventType }),
  listQueueTypes: z.strictObject({ orgId: whose.orgId }).optional(),
  queueType: z.strictObject({ type: queueType, orgId: whose.orgId }),
  list: z
    .strictObject({
      status: z.array(status).optional(),
      metadata: metadataFilter.optional(),
      ...page,
      ...whose
    })
    .optional(),
  create: z
    .strictObject({
      url: url.optional(),
      queue: queue.optional(),
      events,
      description: description.optional(),
      metadata,
      ...whose
    })
    .refine((input) => (input.url === undefined) !== (input.queue === undefined), {
      message: "Pass a `url` or a `queue`, and not both.",
      path: ["url"]
    }),
  destination: z.strictObject({ destinationId: id }),
  update: z
    .strictObject({
      destinationId: id,
      url: url.optional(),
      queue: queue.optional(),
      events: events.optional(),
      description: description.nullable().optional(),
      metadata,
      status: status.optional()
    })
    .refine((input) => changes.some((name) => input[name] !== undefined), "Change at least one thing."),
  rotateSecret: z.strictObject({ destinationId: id, keepPreviousHours }),
  secret: z.strictObject({ destinationId: id, secretId: id }),
  listDeliveries: z
    .strictObject({
      destinationId: id,
      subjectType: subject.subjectType.optional(),
      subjectId: subject.subjectId.optional(),
      ...deliveryFilter
    })
    .refine(({ subjectType, subjectId }) => (subjectType === undefined) === (subjectId === undefined), {
      message: "Pass both `subjectType` and `subjectId`, or neither.",
      path: ["subjectId"]
    }),
  listSubjectDeliveries: z.strictObject({ ...subject, ...deliveryFilter, ...whose }),
  sendTest: z.strictObject({ destinationId: id, type: eventType.optional() }),
  delivery: z.strictObject({ deliveryId: id }),
  listAttempts: z.strictObject({ deliveryId: id, ...page }),
  attempt: z.strictObject({ deliveryId: id, attemptId: id }),
  source: z.strictObject({ source: id }),
  listSourceEvents: z.strictObject({ source: id, ...receivedFilter }),
  listConnections: z.strictObject({ ...page, orgId: whose.orgId }).optional(),
  createConnection: z.strictObject({
    source: id,
    description: description.optional(),
    secret: secret.optional(),
    orgId: whose.orgId
  }),
  connection: z.strictObject({ connectionId: id }),
  updateConnection: z.strictObject({ connectionId: id, description: description.nullable() }),
  addConnectionSecret: z.strictObject({ connectionId: id, secret: secret.optional(), keepPreviousHours }),
  connectionSecret: z.strictObject({ connectionId: id, secretId: id }),
  listConnectionEvents: z.strictObject({ connectionId: id, ...receivedFilter }),
  receivedEvent: z.strictObject({ receivedEventId: id }),
  updateReceivedEvent: z.strictObject({
    receivedEventId: id,
    status: z.literal("pending", 'Send `status: "pending"`, which handles it again.')
  }),
  receive: z
    .strictObject({
      source: id.optional(),
      connectionId: id.optional(),
      id,
      type: id,
      payload: z.unknown(),
      headers: z.record(z.string(), z.string()).optional()
    })
    .refine(
      ({ source, connectionId }) => (source === undefined) !== (connectionId === undefined),
      "Pass a `source` or a `connectionId`, and not both."
    ),
  subject: z.strictObject({ ...subject, exceptEventId }),
  organization: z.strictObject({ orgId: id, exceptEventId }),
  user: z.strictObject({ userId: id })
}

/** What a call gets once its input is checked. */
export type Parsed<Name extends keyof typeof inputs> = z.output<(typeof inputs)[Name]>
