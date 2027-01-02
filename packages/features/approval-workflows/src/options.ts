import type { AnchorKind } from "@better-apps/anchors"
import type { Actor, Author, InferSchemaInput, Share, StandardSchemaV1, SubjectArgs, SubjectRef } from "better-apps"
import type { Flow, Outcome, Person } from "./flow"
import type { Decision, Definition } from "./schema"

/** A moment, as a `Date` or ISO text with a time and an offset, such as `2027-01-05T09:00:00Z`. */
export type When = Date | string

type Check<Args> = (args: Args) => boolean | Promise<boolean>

/** Who started a run: a user, or a person without an account. */
export type Starter = { userId: string } | { name: string; email: string } | { name: string; id: string }

/** A run, as the app's own functions receive it. */
export type RunInfo = {
  id: string
  /** The organization that owns the record, or `null` when the app has none. */
  orgId: string | null
  subjectType: string
  subjectId: string
  /** The part of the record it's for, or `null` for the whole record. */
  spot: string | null
  flow: string
  version: string | null
  title: string | null
  data: Record<string, unknown> | null
  batch: string | null
  /** `null` when the server started it for nobody. */
  starter: Starter | null
}

/** A step, as the app's own functions receive it. */
export type StepInfo = { id: string; key: string; name: string }

/** A response, as a condition on a route receives it. */
export type RouteResponse = {
  decision: Decision
  /** The check that responded, or `null` for a person. */
  check: string | null
  note: string | null
  data: Record<string, unknown> | null
}

/** What a condition receives. */
export type ConditionArgs = {
  run: RunInfo
  /** What ended the step, for a condition on one of its routes. `null` when it was a deadline, and everywhere else. */
  response: RouteResponse | null
}

/** What `dueAt` receives. */
export type DueAtArgs = {
  run: RunInfo
  step: StepInfo
  openedAt: Date
  /** The flow's own deadline, in seconds from when the step opens. */
  dueAfter: number
}

/** Something a program does before a step is approved. */
export type CheckOptions = {
  /** What people see. */
  name: string
  /**
   * Lets a program outside the app respond by naming the record, for any organization's. At least 32 characters. Give an
   * organization's own service the address `respondUrl` returns instead.
   */
  token?: string | undefined
}

/** How workflows work on one kind of record. Without `canStart`, only server code can start a run. */
export type SubjectRules = {
  /** The flows in code that this kind of record can use. */
  flows?: readonly string[] | undefined
  /** Whether an organization's admins can make flows of their own for it. */
  orgFlows?: boolean | undefined
  /** Whether asking someone signed in to approve a record lets them see it. `true` by default. */
  approversCanView?: boolean | undefined
  /** Whether someone who can see the record can start or renew a run on it. */
  canStart?: Check<SubjectArgs & { spot: string | null; flow: string }> | undefined
  /**
   * What there is to approve now, such as the id of a record's latest revision, or `null` when it has none. Every run
   * then starts with it, and nobody starts one for another version from a browser. It's also the version `status` and
   * `requireApproval` ask about when a call names none. Without it, a run has the version its starter sent.
   */
  getVersion?:
    | ((args: SubjectRef & { spot: string | null; flow: string }) => string | null | Promise<string | null>)
    | undefined
  /** Whether a share, such as a link, lets the person it was made for respond. Nobody, by default. */
  canApproveWhenShared?: Check<{ share: Share; run: RunInfo; step: StepInfo }> | undefined
}

/** What every before hook receives. */
export type HookArgs<Input> = {
  input: Input
  /** The run it's about, or `null` for one that hasn't started. */
  run: RunInfo | null
  /** The step it's about, when it's about one. */
  step: StepInfo | null
  /** The signed-in user, or `null` for a person without an account and for the app's own server code. */
  actor: Actor | null
  author: Author | null
  request: Request | null
}

type Hook<Input> = (args: HookArgs<Input>) => Input | Promise<Input>

/** What someone says when they respond, besides their decision. */
export type ResponseInput = {
  /** The step they were shown. */
  stepId: string
  /** Why, in up to 2,000 characters. */
  note?: string | undefined
  /** Facts for a condition on a route to read, up to 4 KB as JSON. */
  data?: Record<string, unknown> | undefined
}

/** The input of `respond`. */
export interface RespondInput extends ResponseInput {
  /** `changes` asks for changes, and `abstain` counts neither for nor against. */
  decision: Decision
}

/** What a check can say about a step. */
export type CheckDecision = Exclude<Decision, "abstain">

/** What a program found, as the check it answers for. */
export type CheckAnswer<Check extends string = string> = {
  /** The check, as the options name it. */
  check: Check
  /** `changes` asks for changes. */
  decision: CheckDecision
  /** Why, in up to 2,000 characters. */
  note?: string | undefined
  /** Facts for a condition on a route to read, up to 4 KB as JSON. */
  data?: Record<string, unknown> | undefined
}

/** What the before hook for `respondForCheck` receives. It can't change the step or the check. */
export type CheckResponse = CheckAnswer & { stepId: string }

/** A step and one of the checks it waits on. */
export type StepCheckInput<Check extends string = string> = { stepId: string; check: Check }

/** The input of a call about one step. */
export type StepInput = {
  /** The step's id, as the run has it. */
  stepId: string
}

/** The input of a call about one run. */
export type RunInput = {
  /** The run's id. */
  runId: string
}

/** The input of `extend`. A before hook gets the date as a `Date`. */
export type ExtendInput<Time = When> = RunInput & {
  /** The approval's new end, which must be in the future. */
  validUntil: Time
}

/** The input of `cancel`. */
export type CancelInput = RunInput & {
  /** Why, for the run's history. Up to 2,000 characters. */
  note?: string | undefined
}

/** The input of `reassign`: who to add at an open step, and who they take the place of, if anyone. */
export type ReassignInput = StepInput & {
  /** The key of the requirement, such as `legal`. Needed when the step asks for more than one thing. */
  requirement?: string | undefined
  /** Someone the step is waiting on by name, who no longer has to respond. */
  from?: Person | undefined
  /** Who to ask. */
  to: Person
}

/** The input of `override`. */
export type OverrideInput = StepInput & {
  /** What an open step is decided as, whatever its count. A step that's decided stays as it is, so it needs none. */
  decision?: Exclude<Decision, "abstain"> | undefined
  /** The step to send the run to, or `approved` or `rejected` to end it. No condition is asked. The usual place, without it. */
  to?: string | undefined
  /** Why, for the run's history. Up to 2,000 characters. */
  note?: string | undefined
}

/** The organization an admin's call is about, for server code. */
export type FlowOrg = {
  /** The organization, for server code: `null` for an app without any. */
  orgId?: string | null | undefined
}

/** An organization's flow, by its key. */
export type FlowRef = FlowOrg & {
  /** The flow's key. */
  flow: string
}

/** The input of `createFlow`. */
export type CreateFlowInput = FlowOrg & {
  /** What names it from then on: lowercase words joined by hyphens, each starting with a letter. */
  key: string
  /** The kinds of records that can use it, each with `orgFlows`. */
  subjectTypes: readonly string[]
  /** The flow, written as one in code is, without a `data` schema. Up to 64 KB as JSON. */
  definition: Definition
  /** Whether runs can start with it. `true` by default. */
  enabled?: boolean | undefined
}

/** The input of `updateFlow`. What it leaves out stays as it is. */
export type UpdateFlowInput = FlowRef &
  Partial<Pick<CreateFlowInput, "subjectTypes" | "definition">> & {
    /** Whether runs can start with it. */
    enabled?: boolean | undefined
    /** The version that was changed, so a change made since isn't lost. */
    ifVersion?: number | undefined
  }

/** The input of `removeFlow`. */
export type RemoveFlowInput = FlowRef & {
  /** The version that was shown, so one that has changed since isn't removed. */
  ifVersion?: number | undefined
}

/**
 * Checks and changes before writes, keyed by action. `respond` has one for each decision instead: `approve`, `reject`,
 * `requestChanges` and `abstain`. A hook runs after the access check, so it only sees callers who may act. It returns
 * the input, changed or not, or throws. It can't change which run or step the call is about.
 */
export type BeforeHooks = {
  start?: Hook<StartInput> | undefined
  approve?: Hook<ResponseInput> | undefined
  reject?: Hook<ResponseInput> | undefined
  requestChanges?: Hook<ResponseInput> | undefined
  abstain?: Hook<ResponseInput> | undefined
  retract?: Hook<StepInput> | undefined
  /** What a check says, from the app's server or a program outside it. */
  respondForCheck?: Hook<CheckResponse> | undefined
  retractForCheck?: Hook<StepCheckInput> | undefined
  renew?: Hook<RunInput> | undefined
  cancel?: Hook<CancelInput> | undefined
  extend?: Hook<ExtendInput<Date>> | undefined
  reassign?: Hook<ReassignInput> | undefined
  override?: Hook<OverrideInput> | undefined
  remind?: Hook<StepInput> | undefined
  createFlow?: Hook<CreateFlowInput> | undefined
  updateFlow?: Hook<UpdateFlowInput> | undefined
  removeFlow?: Hook<RemoveFlowInput> | undefined
}

/** How workflows are set up in an app. */
export type WorkflowsOptions = {
  /** The flows in code, by key: lowercase words joined by hyphens, each starting with a letter. */
  flows: Readonly<Record<string, Flow>>
  /** The app's groups, such as `legal`, each with a function that returns its people when a step opens. */
  groups?:
    | Readonly<Record<string, (args: { run: RunInfo }) => readonly Person[] | Promise<readonly Person[]>>>
    | undefined
  /** The app's conditions, such as `overLimit`, each with a function that says whether it holds. */
  conditions?: Readonly<Record<string, Check<ConditionArgs>>> | undefined
  /** What programs do before a step is approved, such as `brand`. */
  checks?: Readonly<Record<string, CheckOptions>> | undefined
  /** The kinds of records that can have runs, keyed by name. The app declares each in its own `subjects`. */
  subjects: Readonly<Record<string, SubjectRules>>
  /** Who puts an organization's runs right. Only server code, by default. It's asked about people in that organization. */
  canManage?: Check<{ actor: Actor; orgId: string | null }> | undefined
  /** Who sees each vote in a closed vote. Nobody, by default. */
  canSeeVotes?: Check<{ actor: Actor; run: RunInfo; step: StepInfo }> | undefined
  /** Shows someone a step, or hides one. Return `undefined` for the usual answer. */
  canSeeStep?:
    | ((args: {
        actor: Actor | null
        author: Author | null
        run: RunInfo
        step: StepInfo
      }) => boolean | undefined | Promise<boolean | undefined>)
    | undefined
  /** Works out a step's deadline, such as to skip weekends. */
  dueAt?: ((args: DueAtArgs) => Date | Promise<Date>) | undefined
  /** The kinds of pin a run can have, from `@better-apps/anchors`. */
  anchors?: readonly AnchorKind[] | undefined
  /** Where programs outside the app respond. `/api/apps/workflows` by default; follow the app's `basePath`. */
  path?: string | undefined
  /** The app's own address, such as `https://app.example.com`, which `respondUrl` needs. */
  baseUrl?: string | undefined
  hooks?: { before?: BeforeHooks | undefined } | undefined
}

/** A record, or one part of it. */
export type RecordInput<SubjectType extends string = string> = {
  /** The kind of record, as the app names it. */
  subjectType: SubjectType
  /** The record's id. */
  subjectId: string
  /** The part of the record, such as `frame:hero`. The whole record, without one. */
  spot?: string | undefined
}

/** One page of a longer list. */
export type PageInput = {
  /** The `cursor` the page before answered with. */
  cursor?: string | undefined
  /** 20 by default, at most 50. */
  limit?: number | undefined
}

/** Where a run's pin goes on a page. */
export type AnchorInput = {
  /** The kind of pin, which the app sets up. */
  kind: string
  /** Where it goes, as its kind takes it. */
  value: unknown
  /** The content version it was made on. */
  version?: string | null | undefined
}

/** The input of `start`, whatever the flow. */
export type StartInput = RecordInput & {
  /** The key of the flow to start. */
  flow: string
  /** Where to draw the `spot`. Its `version` is the run's, unless it says. Up to 4 KB as JSON. */
  anchor?: AnchorInput | undefined
  /** The app's name for what's being approved, such as a revision's id. What `getVersion` says, by default. */
  version?: string | undefined
  /** What people see the run called. */
  title?: string | undefined
  /** The facts the flow's `data` schema takes, up to 16 KB as JSON. */
  data?: Record<string, unknown> | undefined
  /** The people for each `chosen` word the flow uses. */
  approvers?: Readonly<Record<string, readonly Person[]>> | undefined
  /** Who it's started for, for server code that starts one for someone else. */
  starter?: Person | undefined
  /** When its approval runs out, for server code. The flow's `valid`, by default. */
  validUntil?: Date | undefined
}

type RequirementOf<F extends Flow> =
  | F["steps"][number]["requires"][number]
  | (F["detours"] extends readonly (infer DetourStep extends { requires: readonly unknown[] })[]
      ? DetourStep["requires"][number]
      : never)

/** The words a flow uses for people whoever starts the run chooses, such as `client`. */
export type ChosenOf<F extends Flow> =
  RequirementOf<F> extends infer Requirement
    ? Requirement extends { chosen: infer Word extends string }
      ? Word
      : never
    : never

/** The keys of a flow's steps, with the `starter` step every flow has. */
export type StepKeyOf<F extends Flow> =
  | F["steps"][number]["key"]
  | (F["detours"] extends readonly (infer DetourStep extends { key: string })[] ? DetourStep["key"] : never)
  | "starter"

// A flow typed only as `Flow` could have a schema or not, and any words, so what it takes is checked when a run starts.
type DataInput<F extends Flow> = F extends { data: infer Schema extends StandardSchemaV1 }
  ? { data: InferSchemaInput<Schema> }
  : "data" extends keyof F
    ? Pick<StartInput, "data">
    : { data?: undefined }

type ApproversInput<F extends Flow> = [ChosenOf<F>] extends [never]
  ? { approvers?: undefined }
  : string extends ChosenOf<F>
    ? Pick<StartInput, "approvers">
    : { approvers: Readonly<Record<ChosenOf<F>, readonly Person[]>> }

/** What starting one flow takes besides the record: its `data`, and the people for its `chosen` words. */
export type FlowStart<F extends Flow> = Omit<StartInput, keyof RecordInput | "flow" | "anchor" | "data" | "approvers"> &
  DataInput<F> &
  ApproversInput<F>

type AnchorOf<Anchors> = Anchors extends readonly (infer Anchor)[]
  ? Anchor extends AnchorKind<infer Kind, infer Value>
    ? { kind: Kind; value: Value; version?: string | null | undefined }
    : never
  : never

/** The kinds of records whose organizations can make flows of their own. Any, when the options don't say which exist. */
export type OrgSubjectTypeOf<Options extends WorkflowsOptions> =
  string extends SubjectTypeOf<Options>
    ? string
    : {
        [Type in SubjectTypeOf<Options>]: Options["subjects"][Type] extends { orgFlows: false }
          ? never
          : Options["subjects"][Type] extends { orgFlows: boolean }
            ? Type
            : never
      }[SubjectTypeOf<Options>]

/** The keys a run's flow can have: the app's own, and any other once organizations can make flows. */
export type RunFlowKeyOf<Options extends WorkflowsOptions> =
  | FlowKeyOf<Options>
  // Any key at all, written so that an editor still suggests the app's own.
  | ([OrgSubjectTypeOf<Options>] extends [never] ? never : string & Record<never, never>)

/** A record and an organization's flow, whose words and facts are only known when a call is made. */
type OrgFlowRecord<Options extends WorkflowsOptions> = [OrgSubjectTypeOf<Options>] extends [never]
  ? never
  : RecordInput<OrgSubjectTypeOf<Options>> & {
      /** The key of the flow. */
      flow: string
    }

/** The input of `start` for some of an app's own flows. */
export type OwnStartInputOf<Options extends WorkflowsOptions, Keys extends FlowKeyOf<Options>> = {
  [Key in Keys]: RecordInput<SubjectTypeOf<Options>> & {
    /** The key of the flow to start. */
    flow: Key
    /**
     * Where on the record to draw the run's pin: a `kind` the app set up, and a `value` as that kind takes it. Its
     * `version` is the run's, unless it says. Up to 4 KB as JSON.
     */
    anchor?: AnchorOf<Options["anchors"]> | undefined
  } & FlowStart<Options["flows"][Key]>
}[Keys]

/** The input of `start` for an app's own flows, and any flow where organizations make them. */
export type StartInputOf<Options extends WorkflowsOptions> =
  | OwnStartInputOf<Options, FlowKeyOf<Options>>
  | (OrgFlowRecord<Options> & {
      /**
       * Where on the record to draw the run's pin: a `kind` the app set up, and a `value` as that kind takes it. Its
       * `version` is the run's, unless it says. Up to 4 KB as JSON.
       */
      anchor?: AnchorOf<Options["anchors"]> | undefined
    } & Omit<StartInput, keyof RecordInput | "flow" | "anchor">)

/** The input of `moveSpot`. `anchor: null` takes the pin away, and `anchorVersion` alone keeps it where it is. */
export type MoveSpotInput<Anchor extends AnchorInput = AnchorInput> = RunInput & {
  anchor?: Anchor | null | undefined
  /** The content version it's right for now. */
  anchorVersion?: string | null | undefined
}

/** The input of `moveSpot` for an app's own anchor kinds. */
export type MoveSpotInputOf<Options extends WorkflowsOptions> = MoveSpotInput<AnchorOf<Options["anchors"]>>

/** The input of `respondForCheck`: a step, or a record whose open run may be waiting on the check. */
export type RespondForCheckInput = CheckAnswer &
  ({ stepId: string } | (RecordInput & { flow: string; version?: string | undefined }))

/** The input of `respondForCheck` for an app's own checks and flows. */
export type RespondForCheckInputOf<Options extends WorkflowsOptions> = CheckAnswer<CheckKeyOf<Options>> &
  (
    | { stepId: string }
    | (RecordInput<SubjectTypeOf<Options>> & {
        flow: RunFlowKeyOf<Options>
        /** What the check looked at. Needed when the run has a version. */
        version?: string | undefined
      })
  )

/** The names of an app's checks. */
export type CheckKeyOf<Options extends WorkflowsOptions> = keyof NonNullable<Options["checks"]> & string

/** The input of `changed`, whatever the flow. */
export type ChangedInput = RecordInput & {
  /** Only this flow's runs. Every flow's, without one. */
  flow?: string | undefined
  /** What the record is now. A run that was started without one is about the record however it changes. */
  version?: string | undefined
  /** What people see the run called now. It moves nothing. */
  title?: string | undefined
  /** The facts the flow's `data` schema takes, as they are now, up to 16 KB as JSON. */
  data?: Record<string, unknown> | undefined
}

/** The input of `changed` for an app's own flows. Only a flow's own runs take new `data` or a new `title`. */
export type ChangedInputOf<Options extends WorkflowsOptions> =
  | (RecordInput<SubjectTypeOf<Options>> & {
      version: string
      flow?: undefined
      title?: undefined
      data?: undefined
    })
  | {
      [Key in FlowKeyOf<Options>]: RecordInput<SubjectTypeOf<Options>> & {
        flow: Key
        version?: string | undefined
        title?: string | undefined
      } & Partial<DataInput<Options["flows"][Key]>>
    }[FlowKeyOf<Options>]
  | (OrgFlowRecord<Options> & Pick<ChangedInput, "version" | "title" | "data">)

/** The keys of an app's flows. */
export type FlowKeyOf<Options extends WorkflowsOptions> = keyof Options["flows"] & string

/** The kinds of records an app's workflows are set up for. */
export type SubjectTypeOf<Options extends WorkflowsOptions> = keyof Options["subjects"] & string

/** What to suppose a step's answer is in a preview, instead of an approval. */
export type PreviewResponse<StepKey extends string = string> = {
  /** The step's key. */
  step: StepKey
  /** How it would end. `overdue` is what its deadline does. */
  decision: Outcome
  /** The check that would say so, for a condition that asks. */
  check?: string | undefined
  /** What it would say, such as `{ issues: 12 }`, for a condition that reads it. */
  data?: Record<string, unknown> | undefined
}

/** The input of `preview`, whatever the flow. */
export type PreviewInput = Omit<StartInput, "anchor" | "starter" | "validUntil"> & {
  /** What each step would answer, in order. A step without one is approved. */
  responses?: readonly PreviewResponse[] | undefined
}

/** The input of `preview` for an app's own flows, and any flow where organizations make them. */
export type PreviewInputOf<Options extends WorkflowsOptions> =
  | {
      [Key in FlowKeyOf<Options>]: RecordInput<SubjectTypeOf<Options>> & {
        flow: Key
        responses?: readonly PreviewResponse<StepKeyOf<Options["flows"][Key]>>[] | undefined
      } & Omit<FlowStart<Options["flows"][Key]>, "starter" | "validUntil">
    }[FlowKeyOf<Options>]
  | (OrgFlowRecord<Options> & Omit<PreviewInput, keyof RecordInput | "flow">)

/** The input of `override` for an app's own flows, whose steps are known, and any step where organizations make them. */
export type OverrideInputOf<Options extends WorkflowsOptions> = Omit<OverrideInput, "to"> & {
  /**
   * Where the run goes next: a step's key, or `approved` or `rejected` to end it. No condition is asked. Without it, the
   * run goes where the flow says.
   */
  to?:
    | "approved"
    | "rejected"
    | { [Key in FlowKeyOf<Options>]: StepKeyOf<Options["flows"][Key]> }[FlowKeyOf<Options>]
    | ([OrgSubjectTypeOf<Options>] extends [never] ? never : string & Record<never, never>)
    | undefined
}

/** The input of `createFlow` for the kinds of records an app lets organizations make flows for. */
export type CreateFlowInputOf<Options extends WorkflowsOptions> = Omit<CreateFlowInput, "subjectTypes"> & {
  /** The kinds of records that can use it, each with `orgFlows`. */
  subjectTypes: readonly OrgSubjectTypeOf<Options>[]
}

/** The input of `updateFlow` for the kinds of records an app lets organizations make flows for. */
export type UpdateFlowInputOf<Options extends WorkflowsOptions> = Omit<UpdateFlowInput, "subjectTypes"> &
  Partial<Pick<CreateFlowInputOf<Options>, "subjectTypes">>
