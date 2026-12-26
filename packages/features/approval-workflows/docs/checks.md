# Checks

A check is a requirement that a program meets: a brand check, a payment, a release pipeline, "every comment is
resolved". Workflows never run it. When its step opens, the app starts the work, wherever that runs, and later responds:

```ts
import type { WorkflowsEventData } from "@better-apps/approval-workflows"
import { defineFeature, type EventHandlers } from "better-apps"

const designApprovals = defineFeature({
  id: "design-approvals",
  on: {
    workflows: {
      "step.opened": async ({ data: { run, step } }): Promise<void> => {
        if (step.checks.includes("brand")) {
          await brandQueue.send({ stepId: step.id, designId: run.subjectId })
        }
      }
    } satisfies EventHandlers<WorkflowsEventData>
  }
})

// In the job, once it's done:
await app.api.workflows.respondForCheck({
  stepId,
  check: "brand",
  decision: "reject",
  note: "3 colors are off brand.",
  data: { issues: 3 }
})
```

`checks` in the options names each one, as `checks: { brand: { name: "Brand check" } }`.

- `decision` is `approve`, `reject` or `changes`, and leads where a person's would. `data` is up to 4 KB, and a
  condition on a [route](flows.md#where-a-step-leads) can read it.
- `respondForCheck` is for server code only. A failure that isn't an answer, such as a payment provider being down, is
  the app's to retry. The run waits.
- **A step that `revises` can't have a check**, since the record can change there after the check responds. Put the
  check on a later step, which opens once the changes are done.
- **Until the step ends, a check can respond again**, and its latest answer counts. `retractForCheck({ stepId, check })`
  goes back to waiting, such as when someone reopens a comment.
- **After the step ends**, the same decision again changes nothing and succeeds. A different one returns `CLOSED`.

## Naming the record

For work that was never given a step, such as the last open comment being resolved, name the record instead:

```ts
await app.api.workflows.respondForCheck({
  ...design,
  flow: "design-approval",
  version: "rev_8",
  check: "feedback",
  decision: "approve"
})
```

- **It returns `null` when no step is waiting on that check**, and nothing is kept. Respond again when the step opens. A
  flow this type of record can't have is `NOT_FOUND` instead.
- When the run has a `version`, leaving it out is refused. An answer for another version returns `null`, so a late one
  never counts for a new version.
- **Repeating an answer returns the run only when the check can't come round again**, for a program that never heard
  back. While the run is going, it returns `null` when another step asks the check too, when an approval can lead back
  to it, or when someone else has sent the run back, because the answer could be about new work.
- **Passing the `stepId` avoids the question**, since a repeat is then always about that step.

## What the app handles

- **An event can arrive twice**, so the step's `id` makes a good key for the job, such as a payment's idempotency key.
- **Something may already be true when the step opens**, such as every comment being resolved. Look then too.
- **A step can end without its check**, such as when the run goes back or is cancelled. `step.ended` says so, for
  stopping the job.
- **A lost job leaves the step waiting.** Give it a [deadline](flows.md#deadlines), or sweep with
  `listCheckRuns({ check: "brand" })`, which has every run waiting on it.

## Programs outside the app

A program that can't call `app.api` responds with one HTTP request, in one of two ways.

**With an address for one step.** `respondUrl({ stepId, check })`, for server code, returns it. Set `baseUrl` to the
app's own address first. The program sends its answer there:

```http
PUT /api/apps/workflows/responses/{code}
Content-Type: application/json

{ "decision": "approve", "note": "All 212 tests passed." }
```

The address is all it takes to respond, so no event or read includes it. Hand it only to the program that does the work.
A program that never heard back sends the same request again. Once the step has ended, the decision, `note` and `data`
must all be the same.

**With a token**, for a program that knows the record and was never handed an address. Set it on the check, as
`checks: { release: { name: "Release pipeline", token: env.RELEASE_TOKEN } }`, with at least 32 characters:

```http
POST /api/apps/workflows/subjects/release/rel_42/flows/release/checks/release/responses
Authorization: Bearer {token}
Content-Type: application/json

{ "version": "a41f", "decision": "approve" }
```

The path has the record's type and id, the flow's key and the check's. For one part of a record, add its
[`spot`](../README.md#spots-in-a-record) to the query, as `?spot=frame:hero`. Repeating an answer follows the same rule
as [naming the record](#naming-the-record) in server code.

A token works for every organization's records, so it's for the app's own programs. Give an organization's own service
the step's address instead.

| Status         | Means                                                             | The program          |
| -------------- | ----------------------------------------------------------------- | -------------------- |
| 204            | It counted, or had already                                        | Is done              |
| 400            | The body doesn't fit, or leaves out the `version` the run has     | Fixes what it sends  |
| 401            | The token is missing or wrong                                     | Needs the right one  |
| 404            | There's nothing at that address                                   | Stops                |
| 409 `CONFLICT` | No step is waiting on the check yet                               | Sends it again later |
| 409 `CLOSED`   | The step or the run has ended with another answer, or without one | Stops                |
| 413            | The body is over 32 KB                                            | Sends less           |

Both are under `/api/apps/workflows`. For an app with another `basePath`, set `path` to match it.
