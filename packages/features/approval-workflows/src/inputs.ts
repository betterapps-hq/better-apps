import { z } from "zod"
import { definitionInput } from "./flowInput.js"
import { asSaved } from "./json.js"
import { limits } from "./limits.js"
import { peopleInput, personInput } from "./people.js"

const rowId = z.string().min(1).max(64)
const word = z.string().min(1).max(64)
const recordFields = {
  subjectType: word,
  subjectId: z.string().min(1).max(255),
  spot: z.string().min(1).max(255).optional()
}
const flow = z.string().min(1).max(64)
const version = z.string().min(1).max(255).optional()
const facts = z.record(z.string(), z.unknown())
const note = z.string().trim().max(limits.note).optional()
const cursor = z.string().min(1).max(512).optional()
/** The organization a call is about, for server code. */
const orgId = z.string().max(255).nullable().optional()
const pageSize = z.number().int().min(1).max(limits.maxPage).optional()

/** Who a page showed they'd respond as. */
const shownAuthor = z
  .union([
    z.object({ type: z.literal("user"), userId: z.string().min(1).max(255) }),
    z.object({ type: z.literal("external"), id: z.string().min(1).max(255) })
  ])
  .optional()

const anchorVersion = z.string().max(255).nullable().optional()
const anchor = z.object({ kind: word, value: z.unknown(), version: anchorVersion })

const start = z.object({
  ...recordFields,
  flow,
  version,
  anchor: anchor.optional(),
  title: z.string().trim().min(1).max(255).optional(),
  data: facts.optional(),
  approvers: z.record(word, peopleInput).optional(),
  starter: personInput.optional(),
  validUntil: z.date().optional()
})

const target = z.object({ ...recordFields, flow, version })

/** What a response carries, as it's saved, since a route's condition can be asked about it before and after that. */
const responseData = facts
  .transform(asSaved)
  .pipe(z.record(z.string(), z.unknown(), "It must be an object that JSON can hold."))
  .optional()

const response = z.object({ stepId: rowId, note, data: responseData })
const answer = z.object({ decision: z.enum(["approve", "reject", "changes"]), note, data: responseData })
const checkAnswer = answer.extend({ check: word })

const subjectTypes = z.array(word).min(1).max(limits.people)
const createFlow = z.object({
  key: flow,
  subjectTypes,
  definition: definitionInput,
  enabled: z.boolean().optional(),
  orgId
})
const flowRef = z.object({ key: flow, orgId })
const ifVersion = z.number().int().optional()

const removed = { orgId, erase: z.boolean().optional() }

export const inputs = {
  start,
  startMany: z.object({ runs: z.array(start).min(1).max(limits.bulk) }),
  preview: z.object({
    ...recordFields,
    flow,
    version,
    title: start.shape.title,
    data: start.shape.data,
    approvers: start.shape.approvers,
    responses: z
      .array(
        z.object({
          step: word,
          decision: z.enum(["approve", "reject", "changes", "overdue"]),
          check: word.optional(),
          data: responseData
        })
      )
      .max(limits.bulk)
      .optional()
  }),
  response,
  respond: response.extend({ author: shownAuthor }),
  retract: z.object({ stepId: rowId, check: word.optional() }),
  retractShown: z.object({ stepId: rowId, check: word.optional(), author: shownAuthor }),
  answer,
  recordAnswer: answer.extend(target.shape),
  checkResponse: checkAnswer.extend({ stepId: rowId }),
  respondForCheck: z.union([checkAnswer.extend({ stepId: rowId }), checkAnswer.extend(target.shape)]),
  stepCheck: z.object({ stepId: rowId, check: word }),
  moveSpot: z.object({ id: rowId, anchor: anchor.nullable().optional(), anchorVersion }),
  approveMany: z.object({ stepIds: z.array(rowId).min(1).max(limits.bulk), note, author: shownAuthor }),
  renew: z.object({ id: rowId }),
  cancel: z.object({ id: rowId, note }),
  // A browser sends a date as a string.
  extend: z.object({ id: rowId, validUntil: z.coerce.date() }),
  changed: z.object({
    ...recordFields,
    flow: flow.optional(),
    version,
    title: start.shape.title,
    data: start.shape.data
  }),
  get: z.union([z.object({ id: rowId }), z.object({ ...recordFields, flow })]),
  list: z.object({
    subjectType: word.optional(),
    subjectId: z.string().min(1).max(255).optional(),
    spot: recordFields.spot,
    flow: flow.optional(),
    latest: z.boolean().optional(),
    open: z.boolean().optional(),
    blocked: z.boolean().optional(),
    check: word.optional(),
    orgId,
    cursor,
    limit: pageSize
  }),
  target,
  statusMany: z.object({ records: z.array(target).min(1).max(limits.bulk) }),
  inbox: z.object({ orgId, cursor, limit: pageSize }).optional(),
  inboxCount: z.object({ orgId }).optional(),
  history: z.object({ id: rowId, cursor, limit: pageSize }),
  organizationHistory: z
    .object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), orgId, cursor, limit: pageSize })
    .optional(),
  createFlow,
  updateFlow: createFlow.partial().extend({ key: flow, ifVersion }),
  removeFlow: flowRef.extend({ ifVersion }),
  getFlow: flowRef,
  listFlows: z.object({ orgId }).optional(),
  reassign: z.object({ stepId: rowId, requirement: word.optional(), from: personInput.optional(), to: personInput }),
  override: z.object({
    stepId: rowId,
    decision: z.enum(["approve", "reject", "changes"]).optional(),
    to: word.optional(),
    note
  }),
  remind: z.object({ stepId: rowId }),
  subject: z.object({ subjectType: word, subjectId: recordFields.subjectId }),
  moveSubject: z.object({
    subjectType: word,
    subjectId: recordFields.subjectId,
    toOrgId: z.string().max(255).nullable()
  }),
  removeUser: z.object({ userId: z.string().min(1).max(255), ...removed }),
  removePerson: z.object({ id: z.string().trim().min(1).max(255), ...removed }),
  removeOrganization: z.object({ orgId: z.string().min(1).max(255) })
}
