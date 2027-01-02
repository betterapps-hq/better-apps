# @better-apps/approval-workflows

Takes any record an app owns through the steps it needs before it's approved: a design a client signs off, an
application a committee votes on, an invoice finance checks. It keeps who was asked, what each of them said and what
happens next. The app decides what needs approval, who's in each group, and what an unapproved record can't do.

## Usage

The feature's id is `workflows`. A **flow** is the template, and a **run** is one use of it on one record:

```ts
import { workflows } from "@better-apps/approval-workflows"
import { createBetterApps } from "better-apps"

export const app = createBetterApps({
  database,
  identity,
  subjects: {
    design: {
      getOrgId: ({ subjectId }) => designs.orgOf(subjectId),
      canView: ({ actor, subjectId }) => designs.isMember(actor, subjectId)
    }
  },
  features: [
    workflows({
      flows: {
        "design-approval": {
          name: "Design approval",
          steps: [
            { key: "designer", requires: [{ starter: true }], revises: true },
            {
              key: "reviews",
              requires: [
                { group: "legal", when: "makesClaims" },
                { chosen: "client", count: "all" }
              ],
              on: { changes: "designer" }
            },
            { key: "publish", requires: [{ role: "account-manager" }] }
          ]
        }
      },
      groups: { legal: ({ run }) => teams.members(run.orgId, "legal") },
      conditions: { makesClaims: ({ run }) => designs.makesClaims(run.subjectId) },
      subjects: {
        design: {
          flows: ["design-approval"],
          getVersion: ({ subjectId }) => designs.latestRevision(subjectId),
          canStart: ({ actor, subjectId }) => designs.canEdit(actor, subjectId),
          canApproveWhenShared: ({ share }) => share.metadata?.canApprove === true
        }
      },
      canManage: ({ actor }) => actor.roles.includes("admin")
    })
  ]
})

const design = { subjectType: "design", subjectId: "des_123" } as const

const { run } = await app.api.workflows.start(
  {
    ...design,
    flow: "design-approval",
    approvers: { client: [{ name: "Sam Reyes", email: "sam@client.example" }] }
  },
  { request }
)

// Whoever the open step is waiting on responds to that step, by the `id` a read gave them.
await app.api.workflows.respond({ stepId, decision: "approve" }, { request })

// Before publishing.
await app.api.workflows.requireApproval({ ...design, flow: "design-approval" })
```

Read from the top, the flow says that the designer who started it signs off first. Then legal and the client review at
the same time, and legal only when the design makes claims. If either asks for changes, it goes back to the designer. An
account manager approves last. [Flows](docs/flows.md) has everything a flow can say.

An organization's admins can make [flows of their own](docs/organization-flows.md) too.

Run `better-apps generate` to add its tables to your schema: `btap_workflows_flow`, `btap_workflows_run`,
`btap_workflows_step`, `btap_workflows_assignment`, `btap_workflows_response` and `btap_workflows_log`.

Deadlines, reminders and approvals that run out need `app.deliverEvents()`
[on a schedule](../../core/better-apps/README.md#events), such as every minute.

**Workflows never do an app's work.** A step waits, and whoever it asks responds. For work that a program does, such as
a payment or a release, it waits on a [check](docs/checks.md). So nothing here retries, polls or cancels a job.

## Actions

Paths start at `/api/apps/workflows`. Server code calls the same actions as `app.api.workflows.<action>`. The
[OpenAPI file](../../../api-reports/better-apps-approval-workflows.openapi.json) has every field, answer and error.

| Action                | Address                                                         | Returns                |
| --------------------- | --------------------------------------------------------------- | ---------------------- |
| `start`               | `POST /runs`                                                    | 201 `{ run, viewer }`  |
| `startMany`           | `POST /run-batches`                                             | `{ batch, results }`   |
| `preview`             | `POST /previews`                                                | `{ steps, state }`     |
| `list`                | `GET /runs`                                                     | `{ runs, cursor }`     |
| `listCheckRuns`       | `GET /checks/:check/runs`                                       | `{ runs, cursor }`     |
| `get`                 | `GET /runs/:runId`                                              | `{ run, viewer }`      |
| `getLatest`           | `GET /subjects/:subjectType/:subjectId/flows/:flow/runs/latest` | `{ run, viewer }`      |
| `status`              | `GET /subjects/:subjectType/:subjectId/flows/:flow/status`      | `{ approved, latest }` |
| `statusMany`          | `POST /status-queries`                                          | `{ statuses }`         |
| `history`             | `GET /runs/:runId/history`                                      | `{ entries, cursor }`  |
| `renew`               | `POST /runs/:runId/renewals`                                    | 201 `{ run, viewer }`  |
| `extend`              | `PATCH /runs/:runId`                                            | `{ run, viewer }`      |
| `cancel`              | `PUT /runs/:runId/cancellation`                                 | `{ run, viewer }`      |
| `respond`             | `PUT /steps/:stepId/responses/me`                               | `{ run, viewer }`      |
| `retract`             | `DELETE /steps/:stepId/responses/me`                            | `{ run, viewer }`      |
| `approveMany`         | `POST /approval-batches`                                        | `{ results }`          |
| `reassign`            | `POST /steps/:stepId/reassignments`                             | `{ run, viewer }`      |
| `override`            | `POST /steps/:stepId/overrides`                                 | `{ run, viewer }`      |
| `remind`              | `POST /steps/:stepId/reminders`                                 | `{ run, viewer }`      |
| `inbox`               | `GET /inbox`                                                    | `{ items, cursor }`    |
| `inboxCount`          | `GET /inbox-count`                                              | `{ count }`            |
| `organizationHistory` | `GET /history`                                                  | `{ entries, cursor }`  |
| `listFlows`           | `GET /flows`                                                    | `{ flows }`            |
| `createFlow`          | `POST /flows`                                                   | 201 `{ flow }`         |
| `getFlow`             | `GET /flows/:flow`                                              | `{ flow }`             |
| `updateFlow`          | `PATCH /flows/:flow`                                            | `{ flow }`             |
| `removeFlow`          | `DELETE /flows/:flow`                                           | 204, nothing           |

- Programs that answer a check have [two addresses of their own](docs/checks.md#programs-outside-the-app).
- Server only: `requireApproval`, `changed`, `moveSpot`, `respondForCheck`, `retractForCheck` and `respondUrl`, and
  `removeSubject`, `moveSubject`, `removeUser`, `removePerson` and `removeOrganization` for upkeep.
- Errors are `WorkflowsError`s. Those that only this feature has are `NOT_APPROVED`, from `requireApproval`, and
  `REJECTED_BY_HOOK`. `CLOSED` says that a step, a run or an approval has ended, so trying again won't help. `CONFLICT`
  says that something else is in the way for now.

## Starting a run

`start({ subjectType, subjectId, flow, spot?, anchor?, version?, title?, data?, approvers? })` is for whoever `canStart`
allows, of those who can see the record by the app's own rules. **Without `canStart`, only server code can start one.**

- A record has one open run for each flow, and for each [`spot`](#spots-in-a-record). Starting another returns
  `CONFLICT`.
- `version` is the app's name for what's being approved, such as a revision's id. With `getVersion` on the record type,
  the app says what it is, and [an approval never covers more than that](#versions).
- `approvers` has the people for each `chosen` word the flow uses, and `data` the facts its `data` schema takes, up to
  16 KB. Both are typed from the flow. A run keeps what the schema returns as JSON, so the app's code always sees a date
  as text. It also saves the `data` as it was given, with anything the schema leaves out, to
  [renew](#approvals-that-run-out) from.
- `startMany({ runs })` starts up to 50 and returns a result for each, in the same order: `{ ok: true, run, viewer }`,
  or `{ ok: false, error }` with the `code`, `message` and `issues` that `start` would have refused it with. They share
  a `batch`, which their events carry. When the app's own code fails for one, its result says `INTERNAL_ERROR`, the
  error goes to `onError`, and the others still start.
- `preview` takes the same as `start` and returns the steps a run would go through, with who each would ask. It supposes
  that everyone approves, unless `responses` says otherwise, such as `[{ step: "reviews", decision: "changes" }]`. In a
  [`separate`](docs/flows.md#options) flow it leaves out anyone an earlier step couldn't be decided without. When any of
  several people could have responded there, it can't say which, so it still lists them all.
- Server code can name the `starter` to start a run for someone else, and set `validUntil`, when its approval runs out.

**A run started in a browser has the `title`, `data` and `approvers` that browser sent**, and the `version`, without
`getVersion`. Check them in `hooks.before.start`. A condition that guards money is safer reading the app's own record.

## Versions

When a record can change after it's approved, give its type a `getVersion`, which returns the version there is now, such
as the id of its latest revision:

```ts
subjects: {
  design: {
    flows: ["design-approval"],
    getVersion: ({ subjectId }) => designs.latestRevision(subjectId)
  }
}
```

- **Every run then starts with that version.** A browser that sends another gets `CONFLICT`, since its page is from
  before the record changed. Only server code can start a run for another one. A renewal is for the version there is
  now.
- **`requireApproval` and `status` ask about that version** when a call names none, so changing a record takes away its
  approval until someone approves it again. A list asks `getVersion` about each of its records.
- **A run approves only the version it has.** One without a version approves the record as a whole, however it changes,
  and never counts when a version is asked about.
- Return `null` for a record that has no version. Without `getVersion`, a run has the `version` its starter sent.

## Responding

`respond({ stepId, decision, note?, data? })` saves what someone says at a step that asks them:

| `decision` | Does                                                                   |
| ---------- | ---------------------------------------------------------------------- |
| `approve`  | Counts toward every requirement the person is in                       |
| `reject`   | Ends the step, or counts as a vote against                             |
| `changes`  | Ends the step and sends the run back, to whoever started it by default |
| `abstain`  | Takes them out of the step                                             |

- **It takes the `stepId` the person was shown.** A step has a new id each time it opens and returns `CLOSED` once it
  has ended, so nobody approves a new version from a page they left open.
- The same decision, `note` and `data` again change nothing and succeed, also after the step has ended, so a page can
  send a response again when it never heard back. A different one returns `CONFLICT` until they `retract({ stepId })`
  the first.
- The response and what follows from it are saved together, so `respond` returns the run with its next step open.
- `approveMany({ stepIds, note? })` approves up to 50 steps, and says which couldn't be, as `startMany` does.
- `cancel({ runId, note? })` ends a run with nothing decided. It's for the signed-in person who started it and for
  admins. The first one counts, and cancelling again changes nothing.

### People without an account

A step can ask `{ name, email }`, or `{ name, id }` for an app with its own guest system. Workflows have no links or
cookies of their own. They ask core who's [visiting](../../core/better-apps/docs/visitors.md):

- Someone signed in responds as themselves: to what waits on their user id, a role they have, or an email address their
  sign-in provider has verified. A user and their verified address are one person.
- Someone a link was made for responds to what waits on their address or `id`, when the app's `canApproveWhenShared`
  allows one of their shares. Nobody can by default.
- A guest can't respond, since nobody knows who they are.

A call from someone who isn't signed in must include the `author` its page showed: the read's `viewer.author`, as it was
read. Over HTTP it's JSON in the `Shown-Author` header, as in
`Shown-Author: {"type":"external","name":"Alex","id":"kX3vT9"}`.

## Spots in a record

A run can be for one part of a record, such as a frame of a design, and have a pin that says where to draw it:

```ts
import { elementAnchor } from "@better-apps/anchors"

// In the options: anchors: [elementAnchor()]
await app.api.workflows.start(
  {
    ...design,
    flow: "client-sign-off",
    spot: "frame:hero",
    anchor: { kind: "element", value: { selector: "[data-frame='hero']" } },
    version: "rev_8",
    approvers: { client: [{ name: "Sam Reyes", email: "sam@client.example" }] }
  },
  { request }
)
```

- **`spot` is a key the app chooses.** Each has its own run for each flow, so the hero and the footer can wait on the
  client at once. Whether a design is approved once all its frames are is the app's call.
- **Without a `spot`, a call is about the whole record's own run.** Only `changed` differs: it reaches every run on the
  record.
- **`anchor` only says where to draw it**, with the kinds from [`@better-apps/anchors`](../anchors/README.md). A run
  answers its `anchor` as `{ kind, value, version }`, or `null` without one, and `useAnchorPosition` takes the run. The
  pin counts as made on the run's `version`, unless the anchor has a `version` of its own.
- `moveSpot({ runId, anchor?, anchorVersion? })`, for server code, moves a pin and changes nothing else. `anchorVersion`
  alone says that it's still right for a new version, and `anchor: null` takes it away.
- `list({ ...record, latest: true })` returns the latest run for each spot and flow.

## When the record changes

Only the app knows when a change matters, so its server says so:

```ts
await app.api.workflows.changed({ ...design, version: "rev_9" })
```

- **A new `version` sends an open run back to its first step**, so everyone sees the final one. In a flow with
  `keepPlace`, its step opens again instead, without the responses it had.
- **At an open step that `revises`, the run carries on**, since making changes is what the step is for.
- **A change never skips a review.** When an earlier step now asks something it didn't, such as finance once an amount
  goes over the limit, the run goes to that step before any after it.
- It reaches every open run on the record, whatever its `spot`. Name a `spot` or `flow` to reach fewer.
- With a `flow`, it also takes new `data`, which does the same as a new version, and a new `title`, which moves nothing.
- A run that was started without a `version` is about the record however it changes, so a new version leaves it alone. A
  run that has ended stays as it is, for the version it names.
- The same change again does nothing. When the app's code fails for one run, the others still change, and calling it
  again finishes the rest.

## Approvals that run out

A flow's `valid`, or `start({ validUntil })` from server code, gives an approval an end. It becomes `lapsed` at that
moment, even before `run.lapsed` is delivered.

- **`renew({ runId })`** starts a run like one that was approved, for whoever `canStart` allows. Everyone is asked
  again, and the old approval stands until the new run is decided or its time runs out.
  - The new run starts with the `data` the old one was given, which the flow's schema gets again as JSON. So a schema
    that takes a date must take it as text. `hooks.before.start` runs too, so an app that sets the `data` there sets it
    again.
  - Without `valid`, it lasts as long as `validUntil` gave the first run when that started.
- **`extend({ runId, validUntil })`** moves the end of an approval that hasn't run out, with nobody asked. It's for
  admins, and a renewal doesn't keep the new end.
- **An approval that a newer run has replaced runs out without an event.** A run replaces it by being decided for the
  same version, as a renewal is. A renewal can also be approved while `run.lapsed` is on its way, so ask `status` before
  undoing anything.

## Putting a run right

These are for the people `canManage` allows, and `list({ blocked: true })` has the runs that need them:

- **`reassign({ stepId, requirement?, from?, to })`** asks someone else at an open step, in place of `from` or as well
  as everyone else. A step that asks for several things needs the `requirement`, by its key, such as `legal`. Someone
  who has responded can't be replaced, and nobody can be added whose response wouldn't count.
- **`override({ stepId, decision?, to?, note? })`** decides an open step, whatever its count. The run then goes where
  that `decision` leads, or to the step or end named in `to`. No condition is asked about a step in `to`, so it asks for
  everything it can. At a decided step that the run is stuck after, `to` sends it on, and leaving `to` out tries the
  usual way again. What was decided there stays.
- **`remind({ stepId })`** emits `assignment.reminded` with whoever hasn't responded, at most once an hour.
- **`cancel({ runId, note? })`** ends a run with nothing decided.

The history says which admin did each of them.

## Using the result

Nothing is locked. The app asks before it does what needs approval:

- `requireApproval({ ...record, flow, spot?, version? })`, for server code, returns the approved run or throws
  `NOT_APPROVED`. The run has everything server code sees, whosever request the app is handling.
- `status` takes the same and returns `{ approved, latest }`, for a badge. `statusMany({ records })` does it for up
  to 50.
- Events say when to act, such as confirming a booking on `run.approved`.

The answer comes from the last run of that flow to be decided for that [version](#versions). A run that's still open or
was cancelled changes nothing, so asking again doesn't take an approval away, and a rejection does. When the run has a
`version` and nobody says which one must be approved, `requireApproval` refuses the call.

## Reading

Reads and writes return each run as `{ run, viewer }`. The `run` is what the caller can see. The `viewer` says who
they'd respond as and whether they can start, respond or manage.

- `get({ runId })` reads one run.
- `getLatest({ ...record, flow, spot? })` reads a record's newest run of a flow. The `run` is `null` when there's none
  the caller can see, and the `viewer` still says whether they can start one. A flow this type of record can't have
  returns `NOT_FOUND`.
- `list` takes a record, or no record for admins and server code. `flow`, `spot`, `open`, `blocked` and `latest` narrow
  it.
- `listCheckRuns({ check })` has the open runs that wait on a [check](docs/checks.md), for admins and server code.
- `inbox` has what's waiting on the caller, the soonest deadline first, and `inboxCount` how much, up to 100. Server
  code that names a user as the `author` also passes `orgId`, the organization whose roles count, or `null` for none.
- `history({ runId })` pages through everything that happened to a run, the latest first.
- `organizationHistory({ from?, to? })` does the same for all of an organization's runs, for admins, such as for an
  export. `from` is the first moment it includes, and `to` the first it leaves out.

A moment, such as `from` or `validUntil`, is a `Date` or ISO text with a time and an offset, such as
`2027-01-05T09:00:00Z`. Over HTTP, dates are always such text. The hooks turn them back into dates.

| Who                                                             | Sees                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Admins, for the organization they're acting in, and server code | Everything, with why a run is blocked and the addresses of people without an account |
| Anyone signed in whom the app's rules let see the record        | The title, `data`, steps, names, responses and history                               |
| Whoever started it and people a step asks, when that isn't them | Its title and state, the steps that have waited on them, and their own responses     |
| Anyone else who can see the record                              | Nothing. `getLatest` and `status` answer as they do for a record without a run       |

- A public record doesn't make its approvals public, so the second row then covers only its organization's members. To
  show everyone a badge, server code asks `status` and passes on what they may know.
- **Being asked lets a signed-in person see the record** while the run is open, as a
  [share](../../core/better-apps/README.md#access-grants) with the metadata `{ runId }`. `approversCanView: false` on a
  record type turns that off.
- Runs are a subject type too, `workflows.run` (`workflowSubjectTypes`), so other features can attach to one. Whoever
  sees its `data` can see it.

## In the browser

The app's client needs `workflowsHttp`, the addresses of the calls:

```ts
import { workflowsHttp } from "@better-apps/approval-workflows/http"
import { createBetterAppsClient } from "better-apps/client"
import type { app } from "./better-apps.server"

const client = createBetterAppsClient<typeof app>({ http: { workflows: workflowsHttp } })
```

`@better-apps/approval-workflows/react` has hooks, and no UI. The app makes them once, from its own type, so nothing
from its configuration reaches the page:

```ts
import { createWorkflowsRepository } from "@better-apps/approval-workflows/react"
import type { app } from "./better-apps.server"

export const { useDesignApproval, useRuns, useWorkflowInbox } = createWorkflowsRepository<typeof app>().views
```

```tsx
function DesignApproval({ designId }: { designId: string }) {
  const approval = useDesignApproval({ subjectType: "design", subjectId: designId })
  const { run, viewer, writeError } = approval

  if (approval.state !== "ready") return null
  return (
    <section>
      {run && <RunSteps steps={run.steps} />}
      {viewer.canStart && <AskForApproval onSubmit={(client) => approval.start({ approvers: { client } })} />}
      {viewer.canRespond && <button onClick={() => approval.approve()}>Approve</button>}
      {writeError && <p role="alert">{writeError.message}</p>}
    </section>
  )
}
```

They need a `BetterAppsProvider` above them, from `@better-apps/react`.

### Every hook

`useRunStatuses` requests each distinct target once per refresh, in batches of up to 50. The result follows the input
order, including repeated targets.

| Hook                                                 | Has                                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useDesignApproval(record)`                          | The `design-approval` flow's latest `run`, the `viewer`, and `start`, `approve`, `reject`, `requestChanges`, `abstain`, `retract`, `renew`, `cancel` |
| `useWorkflow({ ...record, flow })`                   | The same for any flow, such as one a list has                                                                                                        |
| `useRuns(record)`                                    | `runs`, with the latest for each spot and flow, and `startMany`                                                                                      |
| `useWorkflowInbox()`                                 | `items` waiting on the signed-in person, their `count`, and `approveMany`                                                                            |
| `useWorkflowInboxCount()`                            | The `count` alone                                                                                                                                    |
| `useRunHistory(run)`                                 | `entries`, the latest first                                                                                                                          |
| `useRunStatus({ ...record, flow, version? })`        | `approved` and `latest`. A record the viewer can't see isn't approved                                                                                |
| `useRunStatuses(targets)`                            | `statuses` for a list, in order, with `null` for a record the viewer can't see                                                                       |
| `useFlowPreview(input)`                              | `preview`, the steps a run would go through                                                                                                          |
| `useManagedRuns({ open?, blocked?, flow?, check? })` | `runs` of the viewer's organization, for admins, with `reassign`, `override`, `remind`, `extend` and `cancel`                                        |
| `useOrganizationFlows()`                             | The `flows` that organization made, for admins, with `get`, `create`, `update` and `remove`                                                          |
| `useOrganizationHistory({ from?, to? })`             | `entries` for all that organization's runs, for admins, the latest first                                                                             |

**Each flow has its own hook**, named after its key. It checks `data`, the words in `approvers` and the steps' keys as
the app compiles. A flow's key is lowercase words joined by hyphens, each starting with a letter, and its hook can't
take another's name, as `runs` would.

```tsx
// Every frame of a design, each with its own buttons.
const { runs, startMany } = useRuns({ subjectType: "design", subjectId })
await startMany(frames.map((frame) => ({ flow: "client-sign-off", spot: frame.id, approvers })))
runs.map(({ run }) => <FrameApproval key={run.id} run={run} />)

// In FrameApproval. A run is a record too, and it's already loaded.
const { viewer, approve, requestChanges } = useWorkflow(run)

// An inbox, and a badge for it.
const { items, approveMany, hasMore, loadMore } = useWorkflowInbox()
await approveMany({ stepIds: selected })
const { count } = useWorkflowInboxCount()

// What happened to a run.
const { entries } = useRunHistory(run)

// Badges on a page of designs.
const { statuses } = useRunStatuses(designs.map(({ id }) => ({ subjectType: "design", subjectId: id, flow })))
const { approved } = useRunStatus({ subjectType: "design", subjectId, flow })

// Who would be asked, before anyone is. `null` until there's something to preview.
const { preview } = useFlowPreview(client ? { ...design, flow: "design-approval", approvers: { client } } : null)

// An admin's list of what needs them.
const { runs: stuck, reassign, override, remind, cancel } = useManagedRuns({ blocked: true })
await reassign({ stepId: run.step.id, from: { userId: "user_7" }, to: { userId: "user_9" } })
await cancel({ runId: run.id, note: "Started twice." })

// A page where admins make flows. `writeError.issues` says what's wrong with one that's refused.
const { flows, get, create, update, writeError } = useOrganizationFlows()
const flow = await get("two-lawyers")
if (flow) {
  await update({ flow: flow.key, ifVersion: flow.version, definition: { ...flow.definition, name: "Legal" } })
}

// Everything since a date. Keep the date the same between renders, or it never stops loading.
const { entries: thisYear } = useOrganizationHistory({ from: startOfYear })
```

- **Each has a `state`**: `loading`, `ready` or `error`, or `idle` when it's given `null` or an empty list. It stays
  `ready` while it's read again, so nothing flickers or loses focus. `error` says why the latest read failed. What was
  read before stays during temporary failures. An access refusal clears that read and excludes it from `dehydrate()`.
  This includes HTTP 401, 403 and 404 responses even when a proxy sends an empty body.
- **A write returns `null` when it's refused.** Only the most recently started write can set `writeError`. In
  `useOrganizationFlows`, this also applies to `get`.
- **`approve`, `reject`, `requestChanges` and `abstain` each send `respond` with their decision**, for the step the page
  showed and from the person it showed. It's refused when that step has ended, or when someone else has signed in since.
  The hook then reads again.
- **After a write, whatever it changed is read again**, and so is anything that comes back on screen. For everyone
  else's changes, call `refresh()`, or `createWorkflowsClient(client).refresh()` for all of it, such as from a live
  update. When a list is read again, the `useWorkflow` of each run in it is brought up to date too.
- `hasMore` and `loadMore()` page through the inbox, both histories and an admin's list, 20 at a time or as many as
  `limit` says, up to 100. A list keeps as much as it had when it's read again.
- When someone else signs in without a page load, call `createWorkflowsClient(client).reset()`.
- To place a pin, pass a run to `useAnchorPosition` from [`@better-apps/anchors/react`](../anchors/README.md).

### Without React

`@better-apps/approval-workflows/client` has the store the hooks share. Any framework can bind to its `store`:

```ts
import { createWorkflowsClient } from "@better-apps/approval-workflows/client"

const workflows = createWorkflowsClient<typeof app>(client)

await workflows.load("getLatest", { ...design, flow: "design-approval" })
const { run } = workflows.find("getLatest", { ...design, flow: "design-approval" })?.data ?? {}
if (run?.step) {
  await workflows.write("approve", { stepId: run.step.id })
}
```

A server render can `load`, send `dehydrate()` to the page as JSON, and `hydrate()` the page's client with it before the
hooks render.

## The app's rules

| Rule                    | On            | Receives                                             | Decides                                                                         | By default      |
| ----------------------- | ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------- | --------------- |
| `canStart`              | a record type | `actor`, the record, `spot`, `flow`                  | Who can start or renew a run                                                    | Only the server |
| `getVersion`            | a record type | the record, `spot`, `flow`                           | Which [version](#versions) there is to approve now                              | Whoever starts  |
| `canApproveWhenShared`  | a record type | `share`, `run`, `step`                               | Whether a share lets its named person respond                                   | Nobody          |
| `orgFlows`              | a record type | nothing, since it's `true` or `false`                | Whether admins can make [flows of their own](docs/organization-flows.md) for it | They can't      |
| `canManage`             | the feature   | `actor`, `orgId`                                     | Who sees all of an organization's runs, puts them right and makes its flows     | Only the server |
| `canSeeVotes`           | the feature   | `actor`, `run`, `step`                               | Who sees each vote in a closed vote                                             | Nobody          |
| `canSeeStep`            | the feature   | `actor`, `author`, `run`, `step`                     | Who sees a step. `undefined` gives the usual answer                             | As above        |
| `hooks.before.{action}` | the feature   | `input`, `run`, `step`, `actor`, `author`, `request` | Anything else, by changing the input or throwing                                | Nothing         |

```ts
hooks: {
  before: {
    start: async ({ input }) => ({ ...input, data: { amount: await invoices.amountOf(input.subjectId) } }),
    reject: ({ input }) => {
      if (!input.note?.trim()) {
        throw new WorkflowsError("INVALID_INPUT", "Say why you're rejecting this.")
      }
      return input
    }
  }
}
```

`respond` has a hook for each decision instead: `approve`, `reject`, `requestChanges` and `abstain`. A hook runs once
for each call, after the access check. It can't change which record, run or step the call is about. A `WorkflowsError`
keeps its code, and any other error becomes `REJECTED_BY_HOOK`. The start hook also runs for `preview`.

`groups`, `conditions` and `dueAt` can be asked again when two changes meet, so they mustn't change anything.

## When something goes wrong

- **A step with nobody left to ask is never approved or passed over.** The run is `blocked`, and `run.blocked` says
  which requirement needs someone. An admin can [add them](#putting-a-run-right).
- **When a group or condition throws in `start`**, the caller gets the app's error and nothing is saved.
- **When one throws after a response decides a step**, the decision is saved and the run waits there. The outbox tries
  again until the app's code works, reporting each failure to `onError`. After two minutes the run is `blocked` too,
  with the name of what failed and never its error. This needs `app.deliverEvents()` on a schedule.
- **Two changes at once** can't both move a run. The second is worked out again from how things are.

## Removing things

Nothing here is removed by itself, so the app's server says when a record, a person or an organization goes:

```ts
while (!(await app.api.workflows.removeSubject({ subjectType: "design", subjectId })).done);
```

Each call does a part and returns `{ done }`. Call it until that's `true`. Cloudflare D1 limits the queries of a
request, so for a record with hundreds of runs there, give each call a request of its own, such as from a queue.

- **`removeSubject({ subjectType, subjectId })`** removes a record's runs, with everything under them.
- **`moveSubject({ subjectType, subjectId, toOrgId })`** moves them to another organization, and cancels the open ones.
  Move the record first. [Each organization hears its part](#events).
- **`removeUser({ userId, orgId?, erase? })`** takes someone who has left off whatever is waiting on them, from every
  step that hasn't opened and from the flows organizations made. Each open step is counted again, and one with nobody
  left to ask is `blocked`. With an `orgId`, it's only for that organization.
- **`removePerson({ id, orgId?, erase? })`** does the same for a person without an account, by their `id` or address.
- **`removeOrganization({ orgId })`** removes an organization's flows and runs.

What someone decided stays, with their name, since it's the record of who approved. **Call `removeUser` before you
delete their account**, so their name can still be looked up. `erase: true` replaces their name and id wherever
workflows keep them, and clears their notes. The `title` and `data` of a run, and the `data` sent with a response, are
the app's and stay as they are, so keep personal details out of them.

The last call to `removeUser` or `removePerson` leaves the rest to `app.deliverEvents()`, which does a part in each run.
`user.removed` or `person.removed` says when that's done. Take them out of the app's own groups and the flows in its
code too, or a new run asks them again.

When comments' threads or comments have runs, those follow their thread or comment by themselves. A long thread's can
take a few runs of `app.deliverEvents()`.

## Events

Those about a run carry a summary of it: its id, flow, state, version, `batch`, record and spot. `WorkflowsEventData`
types them.

| Event                                                                       | Also carries                                                                                     |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `run.started`                                                               | The `starter`, and the id of the run it `renews`                                                 |
| `run.updated`                                                               | What `changed`, the `title` and `data`, and whether the run `wentBack`                           |
| `run.approved`                                                              | The `step`, the `response` and `votes` that led there, and `validUntil`, when it ends, or `null` |
| `run.rejected`                                                              | The `step`, the `response` and `votes` that led there                                            |
| `run.cancelled`                                                             | The `step`, and the `note` that says why                                                         |
| `run.lapsing`, `run.lapsed`, `run.extended`                                 | `validUntil`, when the approval ends                                                             |
| `run.blocked`                                                               | The `step`, and what it's `blockedBy`                                                            |
| `run.unblocked`                                                             | The `step`, which someone can answer again                                                       |
| `run.moved`                                                                 | `fromOrgId`, the organization it was in before its record moved                                  |
| `step.opened`                                                               | The `step`, with the `people`, `roles` and `checks` it's waiting on                              |
| `step.dueSoon`, `step.overdue`                                              | The `step`, with who and what it's still waiting on, and whether its vote is `closed`            |
| `step.overridden`                                                           | The `step` an admin decided, the `decision`, where they sent the run `to`, and their `note`      |
| `step.ended`                                                                | How the `step` ended, where it led and its `votes`                                               |
| `response.recorded`, `response.retracted`                                   | The `step` and the `response`                                                                    |
| `assignment.added`, `assignment.removed`                                    | The `step`, the `requirement`, the `person`, and a `reason`: `reassigned` or `left`              |
| `assignment.reminded`                                                       | The `step`, with who and what it's still waiting on, and whether its vote is `closed`            |
| `run.removed`                                                               | Nothing more. It's sent for each run that goes with its record or organization                   |
| `flow.created`, `flow.updated`, `flow.removed`                              | The organization's `flow`, without its steps, and no run                                         |
| `subject.removed`, `user.removed`, `person.removed`, `organization.removed` | What was removed, and no run                                                                     |

- **`run.unblocked` is for a step that can be answered again.** A blocked run that goes on another way says so with what
  happens then, such as `step.overridden`, `step.opened` or `run.approved`.
- **An override has what the admin said.** `decision` is `null` for a step that was decided already, and `to` is `null`
  when the flow says where the run goes. `step.ended` says where that was.
- **A run that moves with its record belongs to both organizations.** The one it leaves gets `step.ended` and
  `run.cancelled` when the run was still open, and the one it's in now gets `run.moved`.

Workflows send no notifications. The app sends them from `step.opened`, `step.dueSoon`, `assignment.added` and
`assignment.reminded`, such as a link for each person without an account.

**In a [closed vote](docs/flows.md#votes), no event names who voted.** There's no event for a vote, and the events that
follow from one have no actor or author. A reminder still names whoever hasn't voted, so the app can ask them again.
Anyone the same step asks for something else has events as usual.

### Features that hear every event

Those about a run, except `run.removed`, and those about a flow say
[which organization they're about](../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature
that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets them:

- **About**: the record that the run is for. A flow's events name none.
- **Restricted**: everything about a run on a record that the app says is restricted. Reminders of a step with a closed
  vote, which name who hasn't voted yet. And in an app with `canSeeStep`, every `step.*`, `response.*` and
  `assignment.*` event, since only that function knows who may see them. A flow's events never are.
- **Left out**: `fromOrgId` of `run.moved`. In an app with `canSeeStep`, also the `step`, `response`, `votes` and
  `blockedBy` of a run's events, so they say what became of a run and not at which step.
- **Stays inside**: `run.removed`, `subject.removed`, `user.removed`, `person.removed`, `organization.removed` and the
  events that workflows send themselves.

`workflows.run` answers `isRestricted` by the same rule for its record, and for a run that's gone, so what other
features attach to a run follows it too.

## Query repository

Use `createWorkflowsRepository<typeof app>().endpoints` from `@better-apps/approval-workflows/query` in loaders and
`createWorkflowsRepository<typeof app>()` from `@better-apps/approval-workflows/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
