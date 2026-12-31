import type { WorkflowRun } from "@better-apps/approval-workflows"
import type { InvoiceEventType } from "./db/schema"

/** What can happen on an invoice's timeline, besides comments: what the app records, and its approval. */
export type ActivityType = InvoiceEventType | "asked" | "approved" | "changesRequested" | "rejected" | "withdrawn"

/** One thing that happened to an invoice. */
export interface Activity {
  /** The answer's own id when it's an answer to an approval, which its reason's thread is found by. */
  id: string
  type: ActivityType
  /** Who did it. `null` for a visitor with a link, who isn't told. */
  person: { userId: string | null; name: string | null } | null
  at: Date
}

/** The step a request goes back to when someone asks for changes, which waits on whoever asked for approval. */
export const isStarterStep = (step: { key: string } | null) => step?.key === "starter"

const answers = { approve: "approved", changes: "changesRequested", reject: "rejected" } as const

/** Who asked for an approval, and what everyone said to it since. */
export function activityOfRun(run: Pick<WorkflowRun, "id" | "starter" | "startedAt" | "steps">): Activity[] {
  return [
    { id: run.id, type: "asked", person: run.starter, at: run.startedAt },
    ...run.steps.flatMap((step) =>
      step.responses.flatMap(({ id, decision, person, createdAt }): Activity[] =>
        decision === "abstain"
          ? []
          : [{ id, type: isStarterStep(step) ? "asked" : answers[decision], person, at: createdAt }]
      )
    )
  ]
}
