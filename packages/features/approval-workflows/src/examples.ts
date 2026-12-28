// Made-up pieces for the examples of workflows' events, which share them.
import type { EventFlow, EventResponse, EventRun, EventStep, WaitingEventData } from "./events.js"
import type { EventPerson } from "./people.js"
import type { VoteTotals } from "./schema.js"

export const exampleRun: EventRun = {
  id: "run_example",
  orgId: "org_example",
  subjectType: "design",
  subjectId: "design_example",
  spot: null,
  flow: "design-approval",
  state: "running",
  version: "3",
  batch: null
}

export const exampleStep: EventStep = {
  id: "step_example",
  key: "legal",
  name: "Legal review",
  state: "open",
  dueAt: "2027-01-08T17:00:00.000Z"
}

const examplePerson: EventPerson = {
  userId: "user_example",
  id: null,
  name: "Alex Kim",
  email: "alex@example.com"
}

export const exampleResponse: EventResponse & { person: EventPerson } = {
  id: "response_example",
  person: examplePerson,
  check: null,
  decision: "approve",
  note: "Looks good.",
  data: null
}

/** The step, with who and what it's waiting on. */
export const exampleWaiting: WaitingEventData["step"] = {
  ...exampleStep,
  people: [examplePerson],
  roles: ["manager"],
  checks: ["brand"]
}

export const exampleVotes: VoteTotals[] = [{ requirement: "legal", approved: 3, rejected: 1, abstained: 0 }]

export const exampleFlow: EventFlow = {
  orgId: exampleRun.orgId,
  key: "contract-review",
  name: "Contract review",
  subjectTypes: ["design"],
  enabled: true,
  version: 1
}
