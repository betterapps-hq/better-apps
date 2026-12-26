import { expect, it } from "vite-plus/test"
import { hour, refusal, sam, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow } from "./index.js"

stopTheClock()

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const review = {
  name: "Review",
  steps: [{ key: "all", requires: [{ group: "legal" }, { chosen: "client" }, { check: "brand" }] }]
} as const satisfies Flow

async function started() {
  const app = setup({ review })
  const view = await app.api.start({ ...record, approvers: { client: [sam] } }, app.as("dana"))
  return { ...app, stepId: stepOf(view) }
}

it("says who and what a step is still waiting on", async () => {
  const { api, as, stepId, events } = await started()
  await api.respond({ decision: "approve", stepId }, as("lea"))
  await api.remind({ stepId }, as("ada"))
  expect(events("assignment.reminded")).toMatchObject([
    { author: { userId: "ada" }, data: { step: { key: "all", people: [{ email: sam.email }], checks: ["brand"] } } }
  ])
  expect(JSON.stringify(events("assignment.reminded"))).not.toContain('"code"')
})

it("does it at most once an hour", async () => {
  const { api, as, after, stepId, events, send, identity } = await started()
  await api.remind({ stepId }, as("ada"))
  await after(hour - 90)
  const soon = await send(`POST /steps/${stepId}/reminders`, {}, identity.headers("ada"))
  expect([soon.status, soon.headers.get("retry-after")]).toEqual([429, "90"])
  await after(89)
  expect(await refusal(api.remind({ stepId }, as("ada")))).toEqual({
    code: "RATE_LIMITED",
    message: "They were reminded less than an hour ago."
  })
  await after(1)
  await api.remind({ stepId }, as("ada"))
  expect(events("assignment.reminded")).toHaveLength(2)
})

it("refuses a step with nobody to remind, or that has ended", async () => {
  const { api, as, given } = setup({
    review: { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
  })
  given.groups.legal = []
  const view = await api.start(record, as("dana"))
  expect(await refusal(api.remind({ stepId: stepOf(view) }, as("ada")))).toEqual({
    code: "CONFLICT",
    message: "This step has nobody to remind."
  })
  await api.cancel({ runId: view.run.id }, as("dana"))
  expect(await refusal(api.remind({ stepId: stepOf(view) }, as("ada")))).toMatchObject({ code: "CLOSED" })
})

it("is for the organization's admins, as the app's hook allows", async () => {
  const { api, as, stepId } = await started()
  expect(await refusal(api.remind({ stepId }, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
  const strict = setup(
    { review },
    {
      hooks: {
        before: {
          remind: () => {
            throw new Error("It's the weekend.")
          }
        }
      }
    }
  )
  const view = await strict.api.start({ ...record, approvers: { client: [sam] } }, strict.as("dana"))
  const call = strict.api.remind({ stepId: stepOf(view) }, strict.as("ada"))
  expect(await refusal(call)).toMatchObject({ code: "REJECTED_BY_HOOK" })
  expect(strict.events("assignment.reminded")).toEqual([])
})
