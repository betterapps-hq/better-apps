import { defineAction, defineFeature, type StandardSchemaV1 } from "better-apps"
import type { ShownAuthor } from "./caller.js"
import { cancel } from "./cancelRun.js"
import { changed } from "./changeRecord.js"
import { respond as respondForCheck, respondUrl, retractCheck } from "./checks.js"
import { resolveConfig, type Config } from "./config.js"
import { continueRun } from "./continueRun.js"
import { workflowsEvents, type WorkflowsEventData } from "./events.js"
import { history } from "./history.js"
import { inbox, inboxCount, type InboxOrg } from "./inbox.js"
import { inputs } from "./inputs.js"
import { engineFor, type Context } from "./loadRun.js"
import type {
  CancelInput,
  ChangedInputOf,
  CheckKeyOf,
  CreateFlowInputOf,
  ExtendInput,
  FlowRef,
  MoveSpotInputOf,
  OverrideInputOf,
  PreviewInputOf,
  ReassignInput,
  RecordInput,
  RespondInputOf,
  ResponseInput,
  RunFlowKeyOf,
  StartInputOf,
  SubjectTypeOf,
  UpdateFlowInputOf,
  WorkflowsOptions
} from "./options.js"
import { organizationHistory, type OrganizationHistoryInput } from "./organizationHistory.js"
import { createFlow, getFlow, listFlows, removeFlow, updateFlow } from "./orgFlows.js"
import { override } from "./override.js"
import { passDeadline } from "./passDeadline.js"
import { preview } from "./preview.js"
import { get, list, requireApproval, status, statusMany, type ListInput } from "./readRuns.js"
import { reassign } from "./reassign.js"
import { remind } from "./remind.js"
import { forget, removePerson, removeUser, type RemovePersonInput, type RemoveUserInput } from "./removePeople.js"
import { commentHandlers, follow, moveSubject, removeOrganization, removeSubject } from "./removeRecords.js"
import { renew } from "./renewRun.js"
import { approveMany, respondAs, retractAs } from "./respond.js"
import { checkRoutes } from "./routes.js"
import { workflowsSchema, type Decision } from "./schema.js"
import { moveSpot } from "./spots.js"
import { startMany, startOne } from "./startRun.js"
import { workflowGrants, workflowSubjects } from "./subjects.js"
import { extend, lapse } from "./validity.js"

/** Who a page showed someone they'd respond as. The hooks send it with every write. */
type Shown = { author?: ShownAuthor | undefined }

/** One page of a longer list. */
export type PageInput = {
  cursor?: string | undefined
  /** 20 by default, at most 50. */
  limit?: number | undefined
}

/**
 * Takes records through the steps they need before they're approved. An app says which flows it has and which records
 * can use them, then starts a run and acts on what it decides. Approvals never do an app's work: a step waits, and
 * whoever it asks responds. Runs are a subject type too, `workflows.run`, so other features can attach to one.
 */
export function workflows<const Options extends WorkflowsOptions>(options: Options) {
  type SubjectType = SubjectTypeOf<Options>
  type FlowKey = RunFlowKeyOf<Options>
  type CheckKey = CheckKeyOf<Options>
  type FlowRecord = RecordInput<SubjectType> & { flow: FlowKey }
  type VersionedRecord = FlowRecord & {
    /** What must be approved. Needed when the record's runs have one. */
    version?: string | undefined
  }
  const config = resolveConfig(options)

  /** Declares an action whose callers pass `Input`, which is narrower than what its schema can check. */
  const action =
    <Input>() =>
    <Parsed, Output>(
      schema: StandardSchemaV1<unknown, Parsed>,
      run: (config: Config, context: Context, input: Parsed) => Promise<Output>
    ) =>
      defineAction<StandardSchemaV1<Input, Parsed>, Output>({
        input: schema as StandardSchemaV1<Input, Parsed>,
        handler: async (context) => run(config, context, context.input)
      })
  /** Declares an action that only the app's own server can call. */
  const serverAction =
    <Input>() =>
    <Parsed, Output>(
      schema: StandardSchemaV1<unknown, Parsed>,
      run: (config: Config, context: Context, input: Parsed) => Promise<Output>
    ) =>
      defineAction<StandardSchemaV1<Input, Parsed>, Output, true>({
        input: schema as StandardSchemaV1<Input, Parsed>,
        serverOnly: true,
        handler: async (context) => run(config, context, context.input)
      })
  const respond = (decision: Decision) =>
    action<ResponseInput & Shown>()(inputs.respond, async (given, context, input) =>
      respondAs(given, context, decision, input)
    )

  const comments = commentHandlers(config)

  return defineFeature({
    id: "workflows",
    schema: workflowsSchema,
    events: workflowsEvents,
    subjects: workflowSubjects(config),
    grants: workflowGrants(config),
    usesSubjects: Object.keys(options.subjects),
    options,
    routes: checkRoutes(config),
    on: {
      workflows: {
        "run.check": async (event, context) => {
          await continueRun(engineFor(config, event, context), event.data as WorkflowsEventData["run.check"])
        },
        "step.due": async (event, context) => {
          await passDeadline(engineFor(config, event, context), event.data as WorkflowsEventData["step.due"])
        },
        "run.lapse": async (event, context) => {
          await lapse(engineFor(config, event, context), event.data as WorkflowsEventData["run.lapse"])
        },
        "person.forget": async (event, context) => {
          await forget(engineFor(config, event, context), event.data as WorkflowsEventData["person.forget"])
        },
        "comments.follow": async (event, context) => {
          await follow(engineFor(config, event, context), event.data as WorkflowsEventData["comments.follow"])
        }
      },
      ...(comments ? { comments } : {})
    },
    actions: {
      start: action<StartInputOf<Options>>()(inputs.start, startOne),
      startMany: action<{ runs: readonly StartInputOf<Options>[] }>()(inputs.startMany, startMany),
      preview: action<PreviewInputOf<Options>>()(inputs.preview, preview),
      approve: respond("approve"),
      reject: respond("reject"),
      requestChanges: respond("changes"),
      abstain: respond("abstain"),
      retract: action<{ stepId: string; check?: CheckKey | undefined } & Shown>()(
        inputs.retractShown,
        async (given, context, { check, ...input }) =>
          check === undefined
            ? retractAs(given, context, input)
            : retractCheck(given, context, { stepId: input.stepId, check })
      ),
      approveMany: action<{ stepIds: readonly string[]; note?: string | undefined } & Shown>()(
        inputs.approveMany,
        approveMany
      ),
      renew: action<{ id: string }>()(inputs.renew, renew),
      cancel: action<CancelInput>()(inputs.cancel, cancel),
      extend: action<ExtendInput>()(inputs.extend, extend),
      get: action<{ id: string } | FlowRecord>()(inputs.get, get),
      list: action<ListInput<SubjectType, FlowKey>>()(inputs.list, list),
      status: action<VersionedRecord>()(inputs.target, status),
      statusMany: action<{ records: readonly VersionedRecord[] }>()(inputs.statusMany, statusMany),
      history: action<PageInput & { id: string }>()(inputs.history, history),
      inbox: action<(PageInput & InboxOrg) | undefined>()(inputs.inbox, inbox),
      inboxCount: action<InboxOrg | undefined>()(inputs.inboxCount, inboxCount),
      reassign: action<ReassignInput>()(inputs.reassign, reassign),
      override: action<OverrideInputOf<Options>>()(inputs.override, override),
      remind: action<{ stepId: string }>()(inputs.remind, remind),
      organizationHistory: action<OrganizationHistoryInput | undefined>()(
        inputs.organizationHistory,
        organizationHistory
      ),
      createFlow: action<CreateFlowInputOf<Options>>()(inputs.createFlow, createFlow),
      updateFlow: action<UpdateFlowInputOf<Options>>()(inputs.updateFlow, updateFlow),
      removeFlow: action<FlowRef & { ifVersion?: number | undefined }>()(inputs.removeFlow, removeFlow),
      getFlow: action<FlowRef>()(inputs.getFlow, getFlow),
      listFlows: action<Pick<FlowRef, "orgId"> | undefined>()(inputs.listFlows, listFlows),
      requireApproval: serverAction<VersionedRecord>()(inputs.target, requireApproval),
      changed: serverAction<ChangedInputOf<Options>>()(inputs.changed, changed),
      respond: serverAction<RespondInputOf<Options>>()(inputs.respondForCheck, respondForCheck),
      respondUrl: serverAction<{ stepId: string; check: CheckKey }>()(inputs.stepCheck, respondUrl),
      moveSpot: serverAction<MoveSpotInputOf<Options>>()(inputs.moveSpot, moveSpot),
      removeSubject: serverAction<{ subjectType: SubjectType; subjectId: string }>()(inputs.subject, removeSubject),
      moveSubject: serverAction<{ subjectType: SubjectType; subjectId: string; toOrgId: string | null }>()(
        inputs.moveSubject,
        moveSubject
      ),
      removeUser: serverAction<RemoveUserInput>()(inputs.removeUser, removeUser),
      removePerson: serverAction<RemovePersonInput>()(inputs.removePerson, removePerson),
      removeOrganization: serverAction<{ orgId: string }>()(inputs.removeOrganization, removeOrganization)
    }
  })
}

/** The workflows feature as `workflows()` returns it. */
export type WorkflowsFeature<Options extends WorkflowsOptions = WorkflowsOptions> = ReturnType<
  typeof workflows<Options>
>
