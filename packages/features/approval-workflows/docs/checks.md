# Checks

A check is a requirement that a program meets: a brand check, a payment, a release pipeline, "every comment is
resolved". Workflows never run it. When its step opens, the app starts the work, wherever that runs, and later responds:

```ts
import type { WorkflowsEventData } from "@better-apps/approval-workflows"
import { defineFeature } from "better-apps"

const designApprovals = defineFeature({
  id: "design-approvals",
  on: {
    workflows: {
      "step.opened": async (event): Promise<void> => {
        const { run, step } = event.data as WorkflowsEventData["step.opened"]
        if (step.checks.includes("brand")) {
          await brandQueue.send({ stepId: step.id, designId: run.subjectId })
        }
      }
    }
  }
})

// In the job, once it's done:
await app.api.workflows.respond({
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
- `respond` is for server code only. A failure that isn't an answer, such as a payment provider being down, is the app's
  to retry. The run waits.
- **A step that `revises` can't have a check**, since the record can change there after the check responds. Put the
  check on a later step, which opens once the changes are done.
- **Until the step ends, a check can respond again**, and its latest answer counts. `retract({ stepId, check })` goes
  back to waiting, such as when someone reopens a comment.
- **After the step ends**, the same decision again changes nothing and succeeds. A different one returns `CONFLICT`.

## Naming the record

For work that was never given a step, such as the last open comment being resolved, name the record instead:

```ts
await app.api.workflows.respond({
  ...design,
  flow: "design-approval",
  version: "rev_8",
  check: "feedback",
  decision: "approve"
})
```

- **It returns `null` when no step is waiting on that check**, and nothing is kept. Respond again when the step opens.
- When the run has a `version`, leaving it out is refused. An answer for another version returns `null`, so a late one
  never counts for a new version.
- **Repeating an answer returns the run**, for a program that never heard back. It returns `null` instead when a step
  that asks the check has opened since or is still ahead, because the answer could be about that step. That covers a run
  that someone else sent back, and a flow that asks one check at two steps. There, a repeat between the two returns
  `null`, and counts for the second step once it opens. To avoid that, respond with the `stepId`.

## What the app handles

- **An event can arrive twice**, so the step's `id` makes a good key for the job, such as a payment's idempotency key.
- **Something may already be true when the step opens**, such as every comment being resolved. Look then too.
- **A step can end without its check**, such as when the run goes back or is cancelled. `step.ended` says so, for
  stopping the job.
- **A lost job leaves the step waiting.** Give it a [deadline](flows.md#deadlines), or sweep with
  `list({ check: "brand" })`, which has every run waiting on it.

## Programs outside the app

A program that can't call `app.api` responds with one HTTP request, in one of two ways.

**With an address for one step.** `respondUrl({ stepId, check })`, for server code, returns it. Set `baseUrl` to the
app's own address first. The program sends its answer there:

```http
POST /api/apps/workflows/respond/{code}

{ "decision": "approve", "note": "All 212 tests passed." }
```

The address is all it takes to respond, so no event or read includes it. Hand it only to the program that does the work.

**With a token**, for a program that knows the record and was never handed an address. Set it on the check, as
`checks: { release: { name: "Release pipeline", token: env.RELEASE_TOKEN } }`, with at least 32 characters:

```http
POST /api/apps/workflows/checks/release
Authorization: Bearer {token}

{
  "subjectType": "release",
  "subjectId": "rel_42",
  "flow": "release",
  "version": "a41f",
  "decision": "approve"
}
```

A token works for every organization's records, so it's for the app's own programs. Give an organization's own service
the step's address instead.

| Status | Means                                                                                     |
| ------ | ----------------------------------------------------------------------------------------- |
| 200    | It counted, or had already                                                                |
| 400    | The body doesn't fit, or leaves out the `version` the run has                             |
| 401    | The token is missing or wrong                                                             |
| 404    | There's nothing at that address                                                           |
| 409    | The step has ended with another answer, or none is waiting yet. The program can try later |

Both are under `/api/apps/workflows`. For an app with another `basePath`, set `path` to match it.
