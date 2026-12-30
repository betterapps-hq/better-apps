import { largestPage, maxIdLength } from "better-apps"
import { z } from "zod"
import type { ShownAuthor } from "./caller.js"
import { definitionInput } from "./flowInput.js"
import type { InboxOrg } from "./inbox.js"
import { asSaved } from "./json.js"
import { limits } from "./limits.js"
import type {
  CancelInput,
  ChangedInput,
  CheckResponse,
  CreateFlowInput,
  ExtendInput,
  FlowOrg,
  FlowRef,
  MoveSpotInput,
  OverrideInput,
  PageInput,
  PreviewInput,
  ReassignInput,
  RecordInput,
  RemoveFlowInput,
  RespondForCheckInput,
  RespondInput,
  ResponseInput,
  RunInput,
  StartInput,
  StepCheckInput,
  StepInput,
  UpdateFlowInput
} from "./options.js"
import type { OrganizationHistoryInput } from "./organizationHistory.js"
import { peopleInput, personInput } from "./people.js"
import type { ListCheckRunsInput, ListInput, StatusInput } from "./readRuns.js"
import type { RemovePersonInput, RemoveUserInput } from "./removePeople.js"
import { decisions } from "./schema.js"

const serverOnly = { serverOnly: true }

const rowId = z.string().min(1).max(64)
/** An id that the app or its identity provider made. */
const id = z.string().min(1).max(maxIdLength)
/** A person's id: the one that the app gave, or their email address. */
const personId = z.string().trim().min(1).max(254)
const word = z.string().min(1).max(64)
const recordFields = {
  subjectType: word,
  subjectId: id,
  spot: z.string().min(1).max(255).optional()
}
const flow = z.string().min(1).max(64)
const version = z.string().min(1).max(255).optional()
const facts = z.record(z.string(), z.unknown())
const note = z.string().trim().max(limits.note).optional()
/** The organization a call is about, for server code. */
const orgId = z.string().max(maxIdLength).nullable().optional().meta(serverOnly)
const page = {
  cursor: z.string().min(1).max(512).optional(),
  limit: z.number().int().min(1).max(largestPage).optional()
}

/** A moment, as a `Date` or ISO text. */
const moment = z.union(
  [z.date(), z.iso.datetime({ offset: true }).transform((text) => new Date(text))],
  "Use a date, or ISO text such as 2027-01-05T09:00:00Z."
)

const shownAuthor = z
  .union([
    z.strictObject({ type: z.literal("user"), userId: id }),
    z.strictObject({ type: z.literal("external"), name: z.string(), id: personId })
  ])
  .optional()

const anchorVersion = z.string().max(255).nullable().optional()
const anchor = z.strictObject({ kind: word, value: z.unknown(), version: anchorVersion })

const start = z.strictObject({
  ...recordFields,
  flow,
  version,
  anchor: anchor.optional(),
  title: z.string().trim().min(1).max(255).optional(),
  data: facts.optional(),
  approvers: z.record(word, peopleInput).optional(),
  starter: personInput.optional().meta(serverOnly),
  validUntil: z.date().optional().meta(serverOnly)
})

const target = { ...recordFields, flow, version }

/** What a response carries, as it's saved, since a route's condition can be asked about it before and after that. */
const responseData = facts
  .transform(asSaved)
  .pipe(z.record(z.string(), z.unknown(), "It must be an object that JSON can hold."))
  .optional()

const response = { stepId: rowId, note, data: responseData }
// What a program outside the app sends has no TypeScript type for the spec to read, so its fields are described here.
const answer = {
  decision: z.enum(["approve", "reject", "changes"]).meta({ description: "`changes` asks for changes." }),
  note: note.meta({ description: "Why, for the people who read the response. Up to 2,000 characters." }),
  data: responseData.meta({ description: "Facts for a condition on a route to read. Up to 4 KB." })
}
const checkAnswer = z.strictObject({ ...answer, check: word })

const flowFields = {
  subjectTypes: z.array(word).min(1).max(limits.people),
  definition: definitionInput,
  enabled: z.boolean().optional()
}
const ifVersion = z.number().int().optional()

const removed = { orgId: z.string().max(maxIdLength).nullable().optional(), erase: z.boolean().optional() }

/** Checks what a call takes. Its fields are described where their type is. */
type Takes<Input, Parsed = Input> = z.ZodType<Parsed, Input>

type Inputs = {
  start: Takes<StartInput>
  startMany: Takes<{ runs: readonly StartInput[] }>
  preview: Takes<PreviewInput>
  /** What a before hook for one decision returns. */
  response: Takes<ResponseInput>
  respond: Takes<RespondInput & { author?: ShownAuthor | undefined }>
  step: Takes<StepInput>
  retract: Takes<StepInput & { author?: ShownAuthor | undefined }>
  checkResponse: Takes<CheckResponse>
  respondForCheck: Takes<RespondForCheckInput>
  stepCheck: Takes<StepCheckInput>
  moveSpot: Takes<MoveSpotInput>
  approveMany: Takes<{ stepIds: readonly string[]; note?: string | undefined; author?: ShownAuthor | undefined }>
  run: Takes<RunInput>
  cancel: Takes<CancelInput>
  extend: Takes<ExtendInput, ExtendInput<Date>>
  changed: Takes<ChangedInput>
  getLatest: Takes<RecordInput & { flow: string }>
  list: Takes<ListInput>
  listCheckRuns: Takes<ListCheckRunsInput>
  status: Takes<StatusInput>
  statusMany: Takes<{ records: readonly StatusInput[] }>
  inbox: Takes<(PageInput & InboxOrg) | undefined>
  inboxCount: Takes<InboxOrg | undefined>
  history: Takes<RunInput & PageInput>
  organizationHistory: Takes<OrganizationHistoryInput | undefined, OrganizationHistoryInput<Date> | undefined>
  createFlow: Takes<CreateFlowInput>
  updateFlow: Takes<UpdateFlowInput>
  removeFlow: Takes<RemoveFlowInput>
  getFlow: Takes<FlowRef>
  listFlows: Takes<FlowOrg | undefined>
  reassign: Takes<ReassignInput>
  override: Takes<OverrideInput>
  subject: Takes<{ subjectType: string; subjectId: string }>
  moveSubject: Takes<{ subjectType: string; subjectId: string; toOrgId: string | null }>
  removeUser: Takes<RemoveUserInput>
  removePerson: Takes<RemovePersonInput>
  removeOrganization: Takes<{ orgId: string }>
}

export const inputs: Inputs = {
  start,
  startMany: z.strictObject({ runs: z.array(start).min(1).max(limits.bulk) }),
  preview: z.strictObject({
    ...target,
    title: start.shape.title,
    data: start.shape.data,
    approvers: start.shape.approvers,
    responses: z
      .array(
        z.strictObject({
          step: word,
          decision: z.enum(["approve", "reject", "changes", "overdue"]),
          check: word.optional(),
          data: responseData
        })
      )
      .max(limits.bulk)
      .optional()
  }),
  response: z.strictObject(response),
  respond: z.strictObject({ ...response, decision: z.enum(decisions), author: shownAuthor }),
  step: z.strictObject({ stepId: rowId }),
  retract: z.strictObject({ stepId: rowId, author: shownAuthor }),
  checkResponse: checkAnswer.extend({ stepId: rowId }),
  respondForCheck: z.union([checkAnswer.extend({ stepId: rowId }), checkAnswer.extend(target)]),
  stepCheck: z.strictObject({ stepId: rowId, check: word }),
  moveSpot: z.strictObject({ runId: rowId, anchor: anchor.nullable().optional(), anchorVersion }),
  approveMany: z.strictObject({ stepIds: z.array(rowId).min(1).max(limits.bulk), note, author: shownAuthor }),
  run: z.strictObject({ runId: rowId }),
  cancel: z.strictObject({ runId: rowId, note }),
  extend: z.strictObject({ runId: rowId, validUntil: moment }),
  changed: z.strictObject({
    ...target,
    flow: flow.optional(),
    title: start.shape.title,
    data: start.shape.data
  }),
  getLatest: z.strictObject({ ...recordFields, flow }),
  list: z.strictObject({
    subjectType: word.optional(),
    subjectId: recordFields.subjectId.optional(),
    spot: recordFields.spot,
    flow: flow.optional(),
    latest: z.boolean().optional(),
    open: z.boolean().optional(),
    blocked: z.boolean().optional(),
    orgId,
    ...page
  }),
  listCheckRuns: z.strictObject({ check: word, orgId, ...page }),
  status: z.strictObject(target),
  statusMany: z.strictObject({ records: z.array(z.strictObject(target)).min(1).max(limits.bulk) }),
  inbox: z.strictObject({ orgId, ...page }).optional(),
  inboxCount: z.strictObject({ orgId }).optional(),
  history: z.strictObject({ runId: rowId, ...page }),
  organizationHistory: z.strictObject({ from: moment.optional(), to: moment.optional(), orgId, ...page }).optional(),
  createFlow: z.strictObject({ key: flow, ...flowFields, orgId }),
  updateFlow: z.strictObject({
    flow,
    subjectTypes: flowFields.subjectTypes.optional(),
    definition: definitionInput.optional(),
    enabled: flowFields.enabled,
    ifVersion,
    orgId
  }),
  removeFlow: z.strictObject({ flow, ifVersion, orgId }),
  getFlow: z.strictObject({ flow, orgId }),
  listFlows: z.strictObject({ orgId }).optional(),
  reassign: z.strictObject({
    stepId: rowId,
    requirement: word.optional(),
    from: personInput.optional(),
    to: personInput
  }),
  override: z.strictObject({
    stepId: rowId,
    decision: z.enum(["approve", "reject", "changes"]).optional(),
    to: word.optional(),
    note
  }),
  subject: z.strictObject({ subjectType: word, subjectId: recordFields.subjectId }),
  moveSubject: z.strictObject({
    subjectType: word,
    subjectId: recordFields.subjectId,
    toOrgId: z.string().max(maxIdLength).nullable()
  }),
  removeUser: z.strictObject({ userId: id, ...removed }),
  removePerson: z.strictObject({ id: personId, ...removed }),
  removeOrganization: z.strictObject({ orgId: id })
}

/** What the routes for programs outside the app read, besides the record in the address. */
export const routeInputs = {
  noQuery: z.strictObject({}),
  spotQuery: z.strictObject({ spot: recordFields.spot }),
  record: z.object({ subjectType: word, subjectId: recordFields.subjectId, flow }),
  answer: z.strictObject(answer),
  versionedAnswer: z.strictObject({
    ...answer,
    version: version.meta({ description: "What the check looked at. Needed when the run has a version." })
  })
}
