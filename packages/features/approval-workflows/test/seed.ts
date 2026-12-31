import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import { hashOf } from "../src/ids.js"
import {
  flowModel,
  runModel,
  stepModel,
  assignmentModel,
  responseModel,
  logModel,
  type FlowRow,
  type RunRow,
  type StepRow,
  type AssignmentRow,
  type ResponseRow,
  type LogRow
} from "../src/schema.js"

export async function seedWorkflows(
  random: SeedContext,
  orgId: string,
  users: readonly string[],
  subjects: readonly { id: string; createdAt: Date; createdBy: string }[]
) {
  const subjectType = "comments.thread",
    flow = "review",
    reviewer = random.pick(users)
  const definition = {
    steps: [{ key: "review", selfApproval: true, requires: [{ key: "reviewer", people: [{ userId: reviewer }] }] }]
  }
  const flows: FlowRow[] = [
    {
      id: random.id(),
      orgId,
      key: flow,
      name: "Review",
      subjectTypes: [subjectType],
      definition,
      enabled: true,
      version: 1
    }
  ]
  const runs: RunRow[] = [],
    steps: StepRow[] = [],
    assignments: AssignmentRow[] = [],
    responses: ResponseRow[] = [],
    logs: LogRow[] = []
  for (const { id: subjectId, createdAt, createdBy } of subjects) {
    const runId = random.id(),
      stepId = random.id(),
      startedAt = random.later(createdAt)
    const state = random.pick(["running", "approved", "approved", "rejected"] as const)
    const open = state === "running",
      decidedAt = open ? null : random.later(startedAt)
    const latestKey = await hashOf([orgId, subjectType, subjectId, "", flow])
    const responseId = open ? null : random.id()
    const party = { personId: null, personName: null, personEmail: null, check: null }
    assignments.push({
      ...party,
      id: random.id(),
      runId,
      stepId,
      orgId,
      requirement: "reviewer",
      userId: reviewer,
      role: null,
      code: null,
      open,
      dueBy: new Date("9999-12-31T00:00:00Z")
    })
    const decision = state === "approved" ? "approve" : "reject"
    if (responseId && decidedAt) {
      responses.push({
        ...party,
        id: responseId,
        runId,
        stepId,
        orgId,
        userId: reviewer,
        decision,
        note: null,
        data: null,
        private: false,
        sentHash: null,
        createdAt: decidedAt,
        retractedAt: null
      })
    }
    const asked = ["reviewer"]
    steps.push({
      id: stepId,
      runId,
      key: "review",
      number: 1,
      state: state === "running" ? "open" : state,
      asked,
      ledTo: open ? null : state,
      responseId,
      votes: null,
      dueAt: null,
      openedAt: startedAt,
      endedAt: decidedAt
    })
    let lastNumber = 0
    const log = (type: LogRow["type"], time: Date, userId: string, details: LogRow["details"] = {}) => {
      logs.push({
        id: random.id(),
        runId,
        orgId,
        number: ++lastNumber,
        type,
        stepId: type === "run.started" ? null : stepId,
        responseId: type === "response.recorded" ? responseId : null,
        userId,
        personId: null,
        personName: null,
        aboutUserId: null,
        aboutPersonId: null,
        aboutName: null,
        details,
        private: false,
        eventId: null,
        createdAt: time
      })
    }
    log("run.started", startedAt, createdBy)
    log("step.opened", startedAt, createdBy)
    if (decidedAt && state !== "running") {
      log("response.recorded", decidedAt, reviewer, { decision })
      log("step.ended", decidedAt, reviewer, { state })
      log(state === "approved" ? "run.approved" : "run.rejected", decidedAt, reviewer)
    }
    runs.push({
      id: runId,
      orgId,
      subjectType,
      subjectId,
      spot: "",
      anchorKind: null,
      anchor: null,
      anchorVersion: null,
      flow,
      flowVersion: 1,
      definition: { ...definition, name: "Review" },
      state,
      stepId: open ? stepId : null,
      blocked: false,
      blockedBy: null,
      version: null,
      title: null,
      data: null,
      givenData: null,
      approvers: {},
      batch: null,
      starterUserId: createdBy,
      starterPersonId: null,
      starterName: null,
      starterEmail: null,
      starterLeft: false,
      removals: 0,
      activeKey: open ? latestKey : null,
      latestKey,
      number: 1,
      lastNumber,
      progress: { opened: 1, taken: {}, asked: { review: asked }, stale: [] },
      startedAt,
      decidedAt,
      validUntil: null
    })
  }
  return {
    [flowModel]: flows,
    [runModel]: runs,
    [stepModel]: steps,
    [assignmentModel]: assignments,
    [responseModel]: responses,
    [logModel]: logs
  }
}
