import { setupFeature, type EventHandlers, type StandardSchemaV1 } from "better-apps"
import type { ShownAuthor } from "./caller.js"
import { cancel } from "./cancelRun.js"
import { changed } from "./changeRecord.js"
import { respondForCheck, respondUrl, retractForCheck } from "./checks.js"
import { resolveConfig, type Config } from "./config.js"
import { continueRun } from "./continueRun.js"
import { eventsFor, workflowsEvents, type WorkflowsEventData } from "./events.js"
import { history } from "./history.js"
import { workflowsHttp } from "./http.js"
import { inbox, inboxCount, type InboxOrg } from "./inbox.js"
import { inputs } from "./inputs.js"
import { engineFor, type Context } from "./loadRun.js"
import type {
  CancelInput,
  ChangedInputOf,
  CheckKeyOf,
  CreateFlowInputOf,
  ExtendInput,
  FlowOrg,
  FlowRef,
  MoveSpotInputOf,
  OverrideInputOf,
  PageInput,
  PreviewInputOf,
  ReassignInput,
  RecordInput,
  RemoveFlowInput,
  RespondForCheckInputOf,
  RespondInput,
  RunFlowKeyOf,
  RunInput,
  StartInputOf,
  StepCheckInput,
  StepInput,
  SubjectTypeOf,
  UpdateFlowInputOf,
  WorkflowsOptions
} from "./options.js"
import { organizationHistory, type OrganizationHistoryInput } from "./organizationHistory.js"
import { createFlow, getFlow, listFlows, removeFlow, updateFlow } from "./orgFlows.js"
import { override } from "./override.js"
import { passDeadline } from "./passDeadline.js"
import { preview } from "./preview.js"
import {
  get,
  getLatest,
  list,
  listCheckRuns,
  requireApproval,
  status,
  statusMany,
  type ListCheckRunsInput,
  type ListInput
} from "./readRuns.js"
import { reassign } from "./reassign.js"
import { remind } from "./remind.js"
import { forget, removePerson, removeUser, type RemovePersonInput, type RemoveUserInput } from "./removePeople.js"
import { commentHandlers, follow, moveSubject, removeOrganization, removeSubject } from "./removeRecords.js"
import { renew } from "./renewRun.js"
import { approveMany, respond, retract } from "./respond.js"
import { respondByCode, respondWithToken } from "./routes.js"
import { workflowsSchema } from "./schema.js"
import { moveSpot } from "./spots.js"
import { startMany, startOne } from "./startRun.js"
import { workflowGrants, workflowSubjects } from "./subjects.js"
import { extend, lapse } from "./validity.js"

const { defineAction } = setupFeature({ events: workflowsEvents })

type Shown = {
  /**
   * Who the page showed the caller as: the `author` in a read's `viewer`, as it was read. The call is refused when
   * they're someone else by now. A signed-in user can leave it out. Anyone else can't.
   */
  author?: ShownAuthor | undefined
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
  type FlowRecord = RecordInput<SubjectType> & {
    /** The flow's key. */
    flow: FlowKey
  }
  type VersionedRecord = FlowRecord & {
    /** What must be approved. What `getVersion` says, by default. Needed when the runs have one and it says nothing. */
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
  const comments = commentHandlers(config)

  return setupFeature({ events: eventsFor(options) }).defineFeature({
    id: "workflows",
    schema: workflowsSchema,
    http: workflowsHttp,
    subjects: workflowSubjects(config),
    grants: workflowGrants(config),
    usesSubjects: Object.keys(options.subjects),
    options,
    routes: {
      /**
       * Responds for one check at one step, for a program that was given this address. The address is all it takes, so
       * the request needs no sign-in.
       *
       * Until the step ends, another answer takes the place of the last one. The same decision, note and data again
       * change nothing and answer 204, also after the step has ended.
       * @throws INVALID_INPUT The body doesn't fit, or its `data` is over 4 KB.
       * @throws PAYLOAD_TOO_LARGE The body is over 32 KB.
       * @throws NOT_FOUND There's nothing to respond to at this address.
       * @throws CLOSED The step has ended, and this isn't what the check said there.
       * @throws CONFLICT Too many others changed the run at once. Send it again.
       * @throws REJECTED_BY_HOOK The app refused it. An app can refuse with another code.
       */
      respondByCode: respondByCode(config),
      /**
       * Responds for a check at whichever step of a record's latest run waits on it now, for one of the app's own
       * programs. It can name records of any organization.
       *
       * Until the step ends, another answer takes the place of the last one. Once it has ended, the same decision again
       * answers 204 and changes nothing, unless the run can still come to a step that asks the check again.
       * @throws INVALID_INPUT The body doesn't fit, its `data` is over 4 KB, it leaves out the `version` the run has,
       * or the app has no workflows for this type of record.
       * @throws PAYLOAD_TOO_LARGE The body is over 32 KB.
       * @throws UNAUTHENTICATED The check's token is missing or wrong, or the check has none.
       * @throws NOT_FOUND This type of record can't have the flow.
       * @throws CONFLICT Nothing waits on the check yet: no run has started, the latest one is about another `version`,
       * or it's at another step. Send it again later.
       * @throws CLOSED The latest run has ended, and this doesn't repeat what counted. Stop, and respond again only
       * when a new run asks.
       * @throws REJECTED_BY_HOOK The app refused it. An app can refuse with another code.
       */
      check: respondWithToken(config)
    },
    on: {
      workflows: {
        "run.check": async (event, context) => {
          await continueRun(engineFor(config, event, context), event.data)
        },
        "step.due": async (event, context) => {
          await passDeadline(engineFor(config, event, context), event.data)
        },
        "run.lapse": async (event, context) => {
          await lapse(engineFor(config, event, context), event.data)
        },
        "person.forget": async (event, context) => {
          await forget(engineFor(config, event, context), event.data)
        },
        "comments.follow": async (event, context) => {
          await follow(engineFor(config, event, context), event.data)
        }
      } satisfies EventHandlers<WorkflowsEventData, typeof workflowsEvents>,
      ...(comments ? { comments } : {})
    },
    actions: {
      /**
       * Lists the runs on a record, or in the caller's organization for its admins, the latest first.
       *
       * On a record, that's the ones the caller can see.
       * @throws INVALID_INPUT Only one of `subjectType` and `subjectId` was sent, the app has no workflows for this
       * type of record, or the `cursor` isn't one an earlier page answered with.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws FORBIDDEN No record was named, and the caller isn't an admin.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       */
      list: action<ListInput<SubjectType, FlowKey>>()(inputs.list, list),
      /**
       * Lists the open runs in the caller's organization that wait on a check, the soonest deadline first.
       * @throws INVALID_INPUT The `cursor` isn't one an earlier page answered with.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       */
      listCheckRuns: action<ListCheckRunsInput<CheckKey>>()(inputs.listCheckRuns, listCheckRuns),
      /**
       * Starts a flow on a record, or on one part of it, and asks the people in its first step to respond.
       *
       * A record has one open run at a time for each flow and `spot`.
       * @throws INVALID_INPUT This type of record can't have the flow, the flow can't be used now, or the `data`,
       * `approvers` or `anchor` don't fit it. When a schema of the app's refused something, `issues` says what.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't start this flow on this record.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws CONFLICT The flow already has an open run here, the record has changed since the `version` that was sent,
       * or too many people started it at once.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      start: action<StartInputOf<Options>>()(inputs.start, startOne),
      /**
       * Starts up to 50 runs in one call. Each one is started or refused on its own.
       *
       * `results` has one item for each of the `runs`, in the same order. A refused one has the error that `start`
       * would have answered with. `batch` is on every run that started and in its events.
       */
      startMany: action<{
        /** What to start, each as `start` takes it. */
        runs: readonly StartInputOf<Options>[]
      }>()(inputs.startMany, startMany),
      /**
       * Reads a run with its steps, what people and checks said, and what the caller can do.
       *
       * Someone who was only asked at one step gets that step, and not the others.
       * @throws UNAUTHENTICATED The caller isn't signed in, and nothing shared with them shows the run.
       * @throws NOT_FOUND The run doesn't exist, or the caller can't see it.
       */
      get: action<RunInput>()(inputs.run, get),
      /**
       * Reads the newest run of a flow on a record, and what the caller can do.
       *
       * Without a run, or with one the caller can't see, `run` is `null`, and `viewer` still says whether they can
       * start one.
       * @throws INVALID_INPUT The app has no workflows for this type of record.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The record doesn't exist, the caller can't see it, or this type of record can't have the
       * flow.
       */
      getLatest: action<FlowRecord>()(inputs.getLatest, getLatest),
      /**
       * Says whether a record is approved, and how its newest run stands.
       *
       * With a `version`, the last run decided for that version counts, so a run about another version, or without one,
       * changes nothing. Without a `version`, it's the one the app says there is now. When the app doesn't say, the last
       * run decided counts, and `approved` is `false` when that run has one. A run that's open or was cancelled doesn't
       * count, so an approval still stands while a newer run is open.
       *
       * Someone who can see the record only because it's public, or through its link, gets the answer for a record
       * without a run, unless they started the run or it asks them.
       * @throws INVALID_INPUT The app has no workflows for this type of record.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The record doesn't exist, the caller can't see it, or this type of record can't have the
       * flow.
       */
      status: action<VersionedRecord>()(inputs.status, status),
      /**
       * Says whether each of up to 50 records is approved, as `status` does for one.
       *
       * `statuses` has one item for each of the `records`, in the same order. It's `null` for a record that doesn't
       * exist or that the caller can't see. A flow that this type of record can't have isn't an error here, as it is in
       * `status`: it answers as one without a run, with `approved: false` and `latest: null`.
       * @throws INVALID_INPUT The app has no workflows for one of the types of records.
       */
      statusMany: action<{
        /** What to look up, each as `status` takes it. */
        records: readonly VersionedRecord[]
      }>()(inputs.statusMany, statusMany),
      /**
       * Shows the steps a run would go through and who they'd ask, without starting it.
       *
       * It supposes that everyone approves, unless `responses` says otherwise.
       * @throws INVALID_INPUT This type of record can't have the flow, the flow can't be used now, or the `data` or
       * `approvers` don't fit it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't start this flow on this record.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws REJECTED_BY_HOOK The app would refuse to start it.
       */
      preview: action<PreviewInputOf<Options>>()(inputs.preview, preview),
      /**
       * Lists what happened in a run, the latest first.
       * @throws INVALID_INPUT The `cursor` isn't one an earlier page answered with.
       * @throws UNAUTHENTICATED The caller isn't signed in, and nothing shared with them shows the run.
       * @throws FORBIDDEN The caller can see a step that asked them, but not the whole history.
       * @throws NOT_FOUND The run doesn't exist, or the caller can't see it.
       */
      history: action<RunInput & PageInput>()(inputs.history, history),
      /**
       * Starts a new run like one that was approved, whether or not the approval has run out.
       *
       * The old approval stands until the new run is decided, or its time runs out.
       * @throws INVALID_INPUT The flow can't be used any more, or the run's `data` no longer fits it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't start this flow on this record.
       * @throws NOT_FOUND The run doesn't exist, or the caller can't see it.
       * @throws CONFLICT The run hasn't been approved yet, or a newer one is already open.
       * @throws CLOSED The run was rejected or cancelled, so there's no approval to renew.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      renew: action<RunInput>()(inputs.run, renew),
      /**
       * Cancels a run before it's decided, for whoever started it and admins.
       *
       * The first cancellation counts. Cancelling again changes nothing, and its `note` isn't saved. An approval the
       * record already has still stands.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller neither started the run nor is an admin.
       * @throws NOT_FOUND The run doesn't exist, or the caller can't see it.
       * @throws CLOSED The run was already approved or rejected.
       * @throws CONFLICT Too many people changed the run at once.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      cancel: action<CancelInput>()(inputs.cancel, cancel),
      /**
       * Changes when an approval runs out, for admins. Nobody is asked to approve again.
       * @throws INVALID_INPUT `validUntil` isn't in the future.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The run doesn't exist, or the caller can't see it.
       * @throws CONFLICT The run hasn't been approved yet, or too many people changed it at once.
       * @throws CLOSED The approval has already run out, or the run was rejected or cancelled.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      extend: action<ExtendInput>()(inputs.extend, extend),
      /**
       * Saves what the caller says at a step that waits on them. Each person has one response at a step.
       *
       * The same decision, note and data again change nothing, also after the step has ended. To say something else,
       * the caller takes their response back first.
       * @throws INVALID_INPUT The `data` is over 4 KB.
       * @throws UNAUTHENTICATED The caller isn't signed in, or is a visitor whose page didn't send `Shown-Author`.
       * @throws FORBIDDEN The step isn't waiting on the caller, or it's a vote and they asked for changes.
       * @throws NOT_FOUND The step doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller already responded something else, they're no longer who their page showed, or too
       * many people changed the run at once.
       * @throws CLOSED The step has ended.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      respond: action<RespondInput & Shown>()(inputs.respond, respond),
      /**
       * Takes back what the caller said at a step that's still open, so it waits on them again.
       *
       * Without a response to take back, it changes nothing.
       * @throws UNAUTHENTICATED The caller isn't signed in, or is a visitor whose page didn't send `Shown-Author`.
       * @throws FORBIDDEN The step never asked the caller.
       * @throws NOT_FOUND The step doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer who their page showed, or too many people changed the run at once.
       * @throws CLOSED The step has ended.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      retract: action<StepInput & Shown>()(inputs.retract, retract),
      /**
       * Approves up to 50 steps in one call. Each one is approved or refused on its own.
       *
       * `results` has one item for each step, in the order of `stepIds`, and one for a step that's named twice. A
       * refused one has the error that `respond` would have answered with. A visitor can only approve steps of one
       * record in a call, since the `id` in their `Shown-Author` is made for that record.
       */
      approveMany: action<
        {
          /** The steps to approve. */
          stepIds: readonly string[]
          /** What to say at every step, in up to 2,000 characters. */
          note?: string | undefined
        } & Shown
      >()(inputs.approveMany, approveMany),
      /**
       * Asks someone at an open step, for admins. They take the place of whoever `from` names, or are asked as well.
       *
       * Someone the step already asks isn't asked twice.
       * @throws INVALID_INPUT The step doesn't ask for that `requirement`, it asks for several and none was named,
       * `from` isn't someone it waits on by name, or `to` can't respond there, such as whoever started the run.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The step doesn't exist, or the caller can't see it.
       * @throws CONFLICT Whoever `from` names has already responded, or too many people changed the run at once.
       * @throws CLOSED The step has ended.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      reassign: action<ReassignInput>()(inputs.reassign, reassign),
      /**
       * Decides an open step whatever people said, or moves on a run that's stuck after one, for admins.
       * @throws INVALID_INPUT An open step needs a `decision`, or the flow has no step called what `to` says.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The step doesn't exist, or the caller can't see it.
       * @throws CONFLICT The step was already decided another way, so only `to` can be sent, or too many people changed
       * the run at once.
       * @throws LIMIT_EXCEEDED The run has been through 500 steps, so it can only be sent to `approved` or `rejected`.
       * @throws CLOSED The run is no longer at this step.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      override: action<OverrideInputOf<Options>>()(inputs.override, override),
      /**
       * Reminds the people an open step still waits on, for admins. A step can be reminded about once an hour.
       *
       * The app hears about it as an event, and sends the reminders itself.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The step doesn't exist, or the caller can't see it.
       * @throws RATE_LIMITED They were reminded less than an hour ago.
       * @throws CONFLICT The step waits on nobody who can be reminded, or too many people changed the run at once.
       * @throws CLOSED The step has ended.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      remind: action<StepInput>()(inputs.step, remind),
      /**
       * Lists the runs that wait on the caller, by the soonest deadline, each at the step that asks them.
       *
       * What only asks one of the caller's roles is from the organization they're in now.
       * @throws INVALID_INPUT The `cursor` isn't one an earlier page answered with.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       */
      inbox: action<(PageInput & InboxOrg) | undefined>()(inputs.inbox, inbox),
      /**
       * Counts what waits on the caller, up to 100, for a badge such as "99+".
       * @throws UNAUTHENTICATED The caller isn't signed in.
       */
      inboxCount: action<InboxOrg | undefined>()(inputs.inboxCount, inboxCount),
      /**
       * Lists what happened in all the runs of the caller's organization, the latest first, for its admins.
       * @throws INVALID_INPUT The `cursor` isn't one an earlier page answered with.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       */
      organizationHistory: action<OrganizationHistoryInput | undefined>()(
        inputs.organizationHistory,
        organizationHistory
      ),
      /**
       * Lists the flows that the caller's organization made, by key, for its admins. It has up to 100, so this is all.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       */
      listFlows: action<FlowOrg | undefined>()(inputs.listFlows, listFlows),
      /**
       * Makes a flow for the caller's organization, for its admins.
       * @throws INVALID_INPUT The `key` isn't lowercase words joined by hyphens, or no run could start with the flow,
       * and `issues` has everything that's wrong, each with the step it's about. Or the flow is over 64 KB.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws TAKEN The app or the organization already has a flow with this `key`.
       * @throws LIMIT_EXCEEDED The organization already has 100 flows.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      createFlow: action<CreateFlowInputOf<Options>>()(inputs.createFlow, createFlow),
      /**
       * Reads one of the flows that the caller's organization made, for its admins.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The organization has no such flow.
       */
      getFlow: action<FlowRef>()(inputs.getFlow, getFlow),
      /**
       * Changes one of the flows that the caller's organization made, for its admins.
       *
       * What's left out stays as it is, and a `definition` takes the place of the whole one. Runs that have started keep
       * the flow as it was. A change that leaves everything the same isn't saved, so the flow keeps its `version`.
       * @throws INVALID_INPUT No run could start with the flow, and `issues` has everything that's wrong, each with the
       * step it's about. Or the flow is over 64 KB.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The organization has no such flow.
       * @throws CONFLICT The flow has changed since the version in `ifVersion`, or too many people changed it at once.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      updateFlow: action<UpdateFlowInputOf<Options>>()(inputs.updateFlow, updateFlow),
      /**
       * Removes one of the flows that the caller's organization made, for its admins.
       *
       * Runs that have started go on, and approvals still stand.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller isn't an admin.
       * @throws NOT_FOUND The organization has no such flow.
       * @throws CONFLICT The flow has changed since the version in `ifVersion`, or while it was being removed.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      removeFlow: action<RemoveFlowInput>()(inputs.removeFlow, removeFlow),
      /**
       * Returns the run that approved a record, for code that does what needs the approval.
       * @throws NOT_APPROVED It isn't approved, or the approval has run out.
       */
      requireApproval: serverAction<VersionedRecord>()(inputs.status, requireApproval),
      /** Says that a record has changed, so its open runs go back to their first step, unless their flow keeps their place. */
      changed: serverAction<ChangedInputOf<Options>>()(inputs.changed, changed),
      /**
       * Responds for a check: at one step, or at whichever step of a record's open run waits on it.
       *
       * It returns `null` when a record was named and none of its steps waits on the check.
       * @throws CLOSED The step that was named has ended with another decision, or without one.
       */
      respondForCheck: serverAction<RespondForCheckInputOf<Options>>()(inputs.respondForCheck, respondForCheck),
      /**
       * Takes back what a check said at an open step, so the step waits on it again.
       * @throws CLOSED The step has ended.
       */
      retractForCheck: serverAction<StepCheckInput<CheckKey>>()(inputs.stepCheck, retractForCheck),
      /** Returns the address a program outside the app responds at, for one check at one step. */
      respondUrl: serverAction<StepCheckInput<CheckKey>>()(inputs.stepCheck, respondUrl),
      /** Moves a run's pin, or takes it away, and changes nothing else about the run. */
      moveSpot: serverAction<MoveSpotInputOf<Options>>()(inputs.moveSpot, moveSpot),
      /** Removes a record's runs, some at a time. */
      removeSubject: serverAction<{ subjectType: SubjectType; subjectId: string }>()(inputs.subject, removeSubject),
      /** Moves a record's runs to the organization that owns it now, some at a time. */
      moveSubject: serverAction<{ subjectType: SubjectType; subjectId: string; toOrgId: string | null }>()(
        inputs.moveSubject,
        moveSubject
      ),
      /** Takes a user off every step and flow that asks them, some at a time. `erase` takes their name off the rest. */
      removeUser: serverAction<RemoveUserInput>()(inputs.removeUser, removeUser),
      /** Takes a person without an account off every step and flow that asks them, as `removeUser` does. */
      removePerson: serverAction<RemovePersonInput>()(inputs.removePerson, removePerson),
      /** Removes an organization's runs and flows, some at a time. */
      removeOrganization: serverAction<{ orgId: string }>()(inputs.removeOrganization, removeOrganization)
    }
  })
}

/** The workflows feature as `workflows()` returns it. */
export type WorkflowsFeature<Options extends WorkflowsOptions = WorkflowsOptions> = ReturnType<
  typeof workflows<Options>
>
