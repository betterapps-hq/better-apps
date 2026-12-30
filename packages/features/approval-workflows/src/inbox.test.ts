import { describe, expect, it } from "vite-plus/test"
import { named, refusal, sam, setup, stepOf } from "../test/app.js"
import type { Flow } from "./index.js"

const record = { subjectType: "design", subjectId: "acme-site" } as const
const within = (hours: number, requires: Flow["steps"][number]["requires"]) => ({
  name: `Within ${hours} hours`,
  steps: [{ key: "review", requires, ...(hours > 0 ? { deadline: { dueAfter: hours * 3600 } } : {}) }]
})

const flows = {
  slow: within(48, [{ group: "legal" }]),
  quick: within(1, [{ group: "legal" }, { role: "account-manager" }]),
  whenever: within(0, [{ role: "account-manager" }, { group: "finance" }]),
  outside: within(2, [{ group: "senior-designers" }])
}

async function waiting() {
  const app = setup(flows)
  app.given.groups["senior-designers"] = [{ name: "Cleo", email: "cleo@client.test" }, sam]
  const ids: Record<string, string> = {}
  for (const flow of Object.keys(flows) as (keyof typeof flows)[]) {
    ids[flow] = stepOf(await app.api.start({ ...record, flow }, app.as("dana")))
  }
  const read = async (...args: Parameters<typeof app.api.inbox>) =>
    (await app.api.inbox(...args)).items.map(({ run }) => run.flow)
  return { ...app, ids, read }
}

describe("inbox", () => {
  it("has what's waiting on someone by their account, address and roles, the soonest deadline first", async () => {
    const { api, as, read } = await waiting()
    expect(await read(undefined, as("lea"))).toEqual(["quick", "slow"])
    // Mia is asked twice at one step, by a role and by a group.
    expect(await read(undefined, as("mia"))).toEqual(["quick", "whenever"])
    expect(await read(undefined, as("cleo"))).toEqual(["outside"])
    expect(await read(undefined, as("gus"))).toEqual([])
    expect(await read(undefined, { author: named(sam) })).toEqual(["outside"])
    expect(await api.inboxCount(undefined, as("mia"))).toEqual({ count: 2 })
  })

  it("leaves out what they've answered, and what a colleague answered for both", async () => {
    const { api, as, ids, read } = await waiting()
    const { run } = await api.respond({ decision: "approve", stepId: ids.quick ?? "" }, as("mia"))
    expect(run?.step?.waitingOn).toMatchObject({ people: [{ userId: "lea" }, { userId: "lou" }], roles: [] })
    expect(await read(undefined, as("mia"))).toEqual(["whenever"])
    expect(await read(undefined, as("lea"))).toEqual(["quick", "slow"])
    expect(await read(undefined, as("max"))).toEqual(["whenever"])
    // Max can still object while the step is open.
    expect((await api.getLatest({ ...record, flow: "quick" }, as("max"))).viewer.canRespond).toBe(true)
    await api.retract({ stepId: ids.quick ?? "" }, as("mia"))
    expect(await read(undefined, as("max"))).toEqual(["quick", "whenever"])
  })

  it("leaves out their own runs", async () => {
    const { api, as, read } = setupOwn()
    await api.start({ ...record, flow: "quick" }, as("mia"))
    expect(await read(undefined, as("mia"))).toEqual([])
    expect(await read(undefined, as("max"))).toEqual(["quick"])
  })

  it("comes in pages that never repeat or skip a step", async () => {
    const { api, as } = await waiting()
    const first = await api.inbox({ limit: 1 }, as("mia"))
    const second = await api.inbox({ limit: 1, cursor: first.cursor ?? "" }, as("mia"))
    expect([first, second].map(({ items }) => items.map(({ run }) => run.flow))).toEqual([["quick"], ["whenever"]])
    expect(second.cursor).toBeNull()
  })

  it("never skips a step after one that asks them several times", async () => {
    const { api, as, given } = setup({
      thrice: within(1, [{ group: "legal" }, { group: "finance" }, { group: "staff" }]),
      once: within(2, [{ group: "finance" }]),
      role: within(3, [{ role: "account-manager" }])
    })
    Object.assign(given.groups, { legal: [{ userId: "mia" }], staff: [{ userId: "mia" }] })
    for (const flow of ["thrice", "once", "role"] as const) {
      await api.start({ ...record, flow }, as("dana"))
    }
    const pages: string[][] = []
    let cursor: string | null = null
    do {
      const page: Awaited<ReturnType<typeof api.inbox>> = await api.inbox(
        { limit: 2, ...(cursor === null ? {} : { cursor }) },
        as("mia")
      )
      pages.push(page.items.map(({ run }) => run.flow))
      ;({ cursor } = page)
    } while (cursor !== null)
    expect(pages.flat()).toEqual(["thrice", "once", "role"])
  })

  it("counts a user's roles in the organization server code names, and refuses to guess it", async () => {
    const { api, as, read } = await waiting()
    const mia = { author: { type: "user", userId: "mia" } } as const
    expect(await refusal(api.inbox(undefined, mia))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await refusal(api.inboxCount(undefined, mia))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await read({ orgId: "acme" }, mia)).toEqual(["quick", "whenever"])
    expect(await api.inboxCount({ orgId: "acme" }, mia)).toEqual({ count: 2 })
    // Only the finance group asks her by name.
    expect(await read({ orgId: null }, mia)).toEqual(["whenever"])
    expect(await refusal(api.inbox({ orgId: "acme" }, as("mia")))).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("reads past a page of steps they've answered", async () => {
    const { api, as } = setup({ quick: within(1, [{ role: "account-manager", count: 2 }]) })
    for (let number = 1; number <= 4; number += 1) {
      const spot = String(number)
      const started = await api.start({ ...record, flow: "quick", spot }, as("dana"))
      if (number < 4) {
        await api.respond({ decision: "approve", stepId: stepOf(started) }, as("mia"))
      }
    }
    const { items } = await api.inbox({ limit: 1 }, as("mia"))
    expect(items.map(({ run }) => run.spot)).toEqual(["4"])
  })

  it("has full pages, and says there's more only when there is, however much they've answered", async () => {
    const { api, as } = setup({ quick: within(1, [{ role: "account-manager", count: 2 }]) })
    const isAnswered = (index: number) => index < 40 || index % 2 === 0
    const runs = Array.from({ length: 50 }, (_, index) => ({
      ...record,
      flow: "quick" as const,
      spot: String(index).padStart(2, "0")
    }))
    const { results } = await api.startMany({ runs }, as("dana"))
    const started = results.flatMap((result) => (result.ok ? [stepOf(result)] : []))
    // The order of the inbox, since runs that started together have the same deadline.
    const stepIds = started.sort()
    await api.approveMany({ stepIds: stepIds.filter((_, index) => isAnswered(index)) }, as("mia"))
    const waits = stepIds.filter((_, index) => !isAnswered(index))
    const page = async (cursor?: string | null) => {
      const { items, cursor: next } = await api.inbox({ limit: 3, ...(cursor ? { cursor } : {}) }, as("mia"))
      return { ids: items.map(({ run }) => run.step?.id), cursor: next }
    }
    const first = await page()
    expect(first).toEqual({ ids: waits.slice(0, 3), cursor: expect.any(String) })
    expect(await page(first.cursor)).toEqual({ ids: waits.slice(3), cursor: null })
    expect(await api.inboxCount(undefined, as("mia"))).toEqual({ count: 5 })
  })

  it("is for people who are signed in", async () => {
    const { api, send } = await waiting()
    expect(await refusal(api.inbox(undefined, { actor: null }))).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(await refusal(api.inbox(undefined))).toMatchObject({ code: "INVALID_INPUT" })
    expect((await send("GET /inbox")).status).toBe(401)
    expect((await send("GET /inbox-count")).status).toBe(401)
  })
})

function setupOwn() {
  const app = setup(flows)
  const read = async (...args: Parameters<typeof app.api.inbox>) =>
    (await app.api.inbox(...args)).items.map(({ run }) => run.flow)
  return { ...app, read }
}
