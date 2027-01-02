// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, render, renderHook, waitFor } from "@testing-library/react"
import type { BetterApp } from "better-apps"
import { StrictMode, useEffect, type ReactNode } from "react"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { day, flows, linkFor, named, sam, stepOf, stopTheClock, type UserId } from "../test/app"
import { browser, type Session } from "../test/browser"
import type { Flow, WorkflowsOptions } from "./index"
import { createWorkflowsRepository } from "./react"

// The default second can run out on a busy computer.
configure({ asyncUtilTimeout: 20_000 })

stopTheClock()

const design = { subjectType: "design", subjectId: "acme-site" } as const
const signOff = {
  name: "Client sign-off",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "client", requires: [{ chosen: "client" }], on: { changes: "legal" } }
  ]
} as const satisfies Flow
const quick = {
  name: "Quick check",
  data: z.object({ pages: z.number() }),
  steps: [
    { key: "designer", requires: [{ starter: true }], revises: true },
    { key: "legal", requires: [{ group: "legal" }] }
  ]
} as const satisfies Flow
const appFlows = { "client-sign-off": signOff, "quick-check": quick }
const approvers = { client: [sam] }

function page(user: UserId | Session, extra: Partial<Omit<WorkflowsOptions, "flows">> = {}) {
  const session = typeof user === "string" ? { userId: user } : user
  const server = browser(appFlows, session, extra)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={server.client}>{children}</BetterAppsProvider>
  )
  const hooks = createWorkflowsRepository<typeof server.app>().views
  /** Shows a hook until it has loaded. */
  const show = async <Result extends { state: string }>(hook: () => Result) => {
    const view = renderHook(hook, { wrapper })
    await waitFor(() => expect(view.result.current.state).not.toBe("loading"))
    return view
  }
  return { ...server, hooks, wrapper, show }
}

it("refreshes the mounted inbox count and runs list after starting a run without a composed view", async () => {
  const { app, wrapper } = page("dana")
  const repository = createWorkflowsRepository<typeof app>()
  const { result } = renderHook(
    () => ({
      count: repository.useInboxCount().data,
      runs: repository.useListRuns(design).data?.pages[0]?.items,
      start: repository.useStartRun().mutateAsync
    }),
    { wrapper }
  )
  await waitFor(() => expect(result.current).toMatchObject({ count: 0, runs: [] }))
  await act(() => result.current.start({ ...design, flow: "quick-check", data: { pages: 1 } }))
  await waitFor(() => expect(result.current).toMatchObject({ count: 1, runs: [{ run: { flow: "quick-check" } }] }))
})

describe("a flow's own hook", () => {
  it("takes a run from its start to its next step", async () => {
    const { hooks, show } = page("dana")
    const { result } = await show(() => hooks.useQuickCheck(design))
    expect(result.current).toMatchObject({ state: "ready", run: null, viewer: { canStart: true, canRespond: false } })
    await act(async () => {
      const run = await result.current.start({ version: "v1", data: { pages: 3 } })
      expect(run?.step?.key).toBe("designer")
    })
    expect(result.current).toMatchObject({ run: { version: "v1" }, viewer: { canStart: false, canRespond: true } })
    await act(() => result.current.approve({ note: "Ready." }))
    expect(result.current).toMatchObject({
      state: "ready",
      run: { step: { key: "legal" }, steps: [{ responses: [{ note: "Ready." }] }, {}] },
      viewer: { canRespond: false },
      writeError: null
    })
  })

  it("keeps a rejection retry current when a loader and an earlier refresh both finish during the save", async () => {
    const { api, as, workflows, hooks, show, hold, answered, unreachable } = page("lea")
    const { result } = await show(() => hooks.useClientSignOff(design))
    const earlier = workflows.dehydrate()
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    await act(() => result.current.refresh())
    expect(result.current.run?.id).toBe(run.id)
    answered.length = 0
    const releaseRead = hold("getLatest")
    const releaseSave = hold("respond")
    try {
      unreachable.add("respond")
      await act(() => result.current.reject())
      expect(result.current.writeError).toMatchObject({ code: "NETWORK_ERROR" })
      await waitFor(() => expect(answered).toContain("getLatest"))
      unreachable.delete("respond")
      let retry!: ReturnType<typeof result.current.reject>
      act(() => {
        retry = result.current.reject()
      })
      await waitFor(() => expect(answered).toContain("respond"))
      act(() => workflows.hydrate(earlier))
      expect(result.current.run?.id).toBe(run.id)
      await act(async () => releaseRead())
      expect(result.current.run?.state).toBe("running")
      await act(async () => {
        releaseSave()
        await retry
      })
      await waitFor(() => expect(result.current.run?.state).toBe("rejected"))
      expect(result.current.writeError).toBeNull()
    } finally {
      releaseRead()
      releaseSave()
    }
  })

  it("makes every other response and change too", async () => {
    const { api, as, hooks, show } = page("lea")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    await act(() => result.current.abstain())
    expect(result.current.viewer.response?.decision).toBe("abstain")
    await act(() => result.current.retract())
    expect(result.current.viewer).toMatchObject({ response: null, canRespond: true })
    await act(() => result.current.requestChanges({ note: "Shorten it." }))
    expect(result.current.run?.steps[0]).toMatchObject({ state: "changesRequested" })
    await act(() => result.current.reject())
    expect(result.current).toMatchObject({ run: { step: { key: "starter" } }, writeError: { code: "FORBIDDEN" } })
  })

  it("cancels, starts again, and renews what was approved", async () => {
    const { api, as, hooks, show } = page("dana")
    const { result } = await show(() => hooks.useQuickCheck(design))
    await act(() => result.current.start({ data: { pages: 3 } }))
    await act(() => result.current.cancel({ note: "Wrong pages." }))
    expect(result.current).toMatchObject({ run: { state: "cancelled" }, viewer: { canStart: true } })
    await act(() => result.current.start({ data: { pages: 4 } }))
    await act(() => result.current.approve())
    await api.respond({ decision: "approve", stepId: stepOf(result.current) }, as("lea"))
    await act(async () => result.current.refresh())
    expect(result.current.run?.state).toBe("approved")
    const first = result.current.run?.id
    await act(() => result.current.renew())
    expect(result.current.run).toMatchObject({ state: "running", data: { pages: 4 } })
    expect(result.current.run?.id).not.toBe(first)
  })

  it("refuses a response to a step that has ended since, then shows where the run is", async () => {
    const { api, as, hooks, show } = page("lea")
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    await api.respond({ decision: "reject", stepId: stepOf({ run }) }, as("lou"))
    await act(async () => expect(await result.current.approve()).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "CLOSED" })
    await waitFor(() => expect(result.current.run?.state).toBe("rejected"))
    expect((await api.get({ runId: run.id })).run?.steps).toMatchObject([{ responses: [{ decision: "reject" }] }])
  })

  it("refuses a response when the page showed someone else", async () => {
    const { api, as, hooks, show, session } = page("lea")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    session.userId = "lou"
    await act(() => result.current.approve())
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
    await waitFor(() => expect(result.current.viewer.author).toMatchObject({ userId: "lou" }))
    await act(() => result.current.approve())
    expect(result.current).toMatchObject({ run: { step: { key: "client" } }, writeError: null })
  })

  it("lets someone respond from a link, and never holds what isn't theirs to see", async () => {
    const { api, as, hooks, show, workflows } = page({ userId: null, links: [linkFor("acme-site")] })
    const started = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started), note: "Watch the trademark." }, as("lea"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    expect(result.current.viewer).toMatchObject({ canRespond: true, author: { type: "external", name: sam.name } })
    const kept = JSON.stringify(workflows.dehydrate())
    expect(kept).not.toContain("trademark")
    expect(kept).not.toContain(sam.email)
    await act(() => result.current.approve({ note: "Love it." }))
    expect(result.current).toMatchObject({ run: { state: "approved" }, writeError: null })
  })

  it("says so when there's nothing to respond to or cancel", async () => {
    const { hooks, show, asked } = page("lea")
    const { result } = await show(() => hooks.useClientSignOff(design))
    asked()
    await act(async () => expect(await result.current.approve()).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
    await act(async () => expect(await result.current.cancel()).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "NOT_FOUND" })
    expect(asked()).toEqual([])
  })

  it("sends only what a response takes, whatever it's called with", async () => {
    const { api, as, hooks, show } = page("lea")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    // What a click handler passes, which can't be sent as JSON.
    const click = { target: window }
    await act(() => result.current.approve(click as object))
    expect(result.current).toMatchObject({ run: { step: { key: "client" } }, writeError: null })
  })

  it("forgets a refusal when it shows another record, or for someone else", async () => {
    const { hooks, wrapper, workflows } = page("lea")
    const { result, rerender } = renderHook((record) => hooks.useClientSignOff(record), {
      wrapper,
      initialProps: { ...design, subjectId: "acme-site" }
    })
    await act(() => result.current.approve())
    expect(result.current.writeError).not.toBeNull()
    rerender({ ...design, subjectId: "acme-shop" })
    expect(result.current.writeError).toBeNull()
    await act(() => result.current.approve())
    act(() => workflows.reset())
    expect(result.current.writeError).toBeNull()
    await waitFor(() => expect(result.current.state).toBe("ready"))
  })
})

describe("keeping current", () => {
  it("reads again when a live update says to, showing what it had meanwhile", async () => {
    const { api, as, hooks, show, workflows } = page("ada")
    const started = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const states: string[] = []
    const { result } = await show(() => {
      const approval = hooks.useClientSignOff(design)
      states.push(approval.state)
      return approval
    })
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    states.length = 0
    act(() => workflows.refresh())
    await waitFor(() => expect(result.current.run?.step?.key).toBe("client"))
    expect(new Set(states)).toEqual(new Set(["ready"]))
  })

  it("reads again when it's back on screen, starting from what it had", async () => {
    const { api, as, hooks, show, wrapper } = page("ada")
    const started = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const first = await show(() => hooks.useClientSignOff(design))
    first.unmount()
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const { result } = renderHook(() => hooks.useClientSignOff(design), { wrapper })
    expect(result.current).toMatchObject({ state: "ready", run: { step: { key: "legal" } } })
    await waitFor(() => expect(result.current.run?.step?.key).toBe("client"))
  })

  it("reads again when it left the screen before its answer came", async () => {
    const { api, as, hooks, wrapper, answered, hold } = page("ada")
    const started = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const release = hold("getLatest")
    const { unmount } = renderHook(() => hooks.useClientSignOff(design), { wrapper })
    await waitFor(() => expect(answered).toEqual(["getLatest"]))
    unmount()
    await act(async () => release())
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const { result } = renderHook(() => hooks.useClientSignOff(design), { wrapper })
    await waitFor(() => expect(result.current.run?.step?.key).toBe("client"))
  })

  it("shares one read between hooks, and loads in strict mode", async () => {
    const { hooks, client, wrapper, asked } = page("lea")
    const both = () => [hooks.useClientSignOff(design), hooks.useWorkflow({ ...design, flow: "client-sign-off" })]
    const { result, unmount } = renderHook(both, { wrapper })
    await waitFor(() => expect(result.current.map(({ state }) => state)).toEqual(["ready", "ready"]))
    expect(asked()).toEqual(["getLatest"])
    unmount()
    const strict = ({ children }: { children: ReactNode }) => (
      <StrictMode>
        <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
      </StrictMode>
    )
    const again = renderHook(() => hooks.useQuickCheck(design), { wrapper: strict })
    await waitFor(() => expect(again.result.current.state).toBe("ready"))
  })

  it.each([false, true])("doesn't read again what the page came with, in strict mode: %s", async (isStrict) => {
    const { hooks, wrapper, workflows, asked } = page("lea")
    await workflows.load("getLatest", { ...design, flow: "client-sign-off" })
    asked()
    const { result } = renderHook(() => hooks.useClientSignOff(design), { wrapper, reactStrictMode: isStrict })
    await act(async () => Promise.resolve())
    expect(result.current).toMatchObject({ state: "ready", viewer: { canStart: true } })
    expect(asked()).toEqual([])
  })

  it("doesn't read again when one component takes over from another", async () => {
    const { hooks, wrapper, asked } = page("lea")
    const Approval = () => <p>{hooks.useClientSignOff(design).state}</p>
    const { findByText, rerender } = render(<Approval key="first" />, { wrapper })
    await findByText("ready")
    asked()
    rerender(<Approval key="second" />)
    await act(async () => Promise.resolve())
    expect(asked()).toEqual([])
  })

  it.each([
    ["reset", false],
    ["reset", true],
    ["refresh", false],
    ["refresh", true]
  ] as const)(
    "loads when an effect above it calls %s as the page opens, in strict mode: %s",
    async (call, isStrict) => {
      const { hooks, client, workflows } = page("lea")
      function Above({ children }: { children: ReactNode }) {
        useEffect(() => workflows[call](), [])
        return <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
      }
      const { result } = renderHook(() => hooks.useClientSignOff(design), { wrapper: Above, reactStrictMode: isStrict })
      await waitFor(() => expect(result.current).toMatchObject({ state: "ready", viewer: { canStart: true } }))
    }
  )

  it("shows nothing once the server won't, such as for someone who signed in from another tab", async () => {
    const { api, as, hooks, show, session, workflows } = page({ userId: "lea" })
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useClientSignOff(design))
    expect(result.current).toMatchObject({ state: "ready", viewer: { canRespond: true } })
    session.userId = "gus"
    act(() => workflows.refresh())
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "NOT_FOUND" }))
    expect(result.current).toMatchObject({ state: "error", run: null, viewer: { author: null, canRespond: false } })
  })

  it("reports a failed read, and reads again on refresh", async () => {
    const { hooks, show, session } = page({ userId: null })
    const { result } = await show(() => hooks.useClientSignOff(design))
    expect(result.current).toMatchObject({ state: "error", error: { code: "UNAUTHENTICATED" }, run: null })
    session.userId = "lea"
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ state: "ready", error: null, viewer: { canStart: true } })
  })
})

describe("useRuns", () => {
  it("starts a run for each spot, which the rows then share", async () => {
    const { hooks, show, wrapper, asked } = page("dana")
    const { result } = await show(() => hooks.useRuns(design))
    await act(async () => {
      const started = await result.current.startMany([
        { flow: "client-sign-off", spot: "hero", approvers },
        { flow: "client-sign-off", spot: "footer", approvers },
        { flow: "client-sign-off", spot: "hero", approvers }
      ])
      expect(started?.results.map(({ ok }) => ok)).toEqual([true, true, false])
    })
    await waitFor(() => expect(result.current.runs).toHaveLength(2))
    asked()
    const rows = renderHook(() => result.current.runs.map(({ run }) => hooks.useWorkflow(run)), { wrapper })
    expect(rows.result.current.map(({ state, run }) => [state, run?.spot]).sort()).toEqual([
      ["ready", "footer"],
      ["ready", "hero"]
    ])
    expect(asked()).toEqual([])
    await act(() => rows.result.current[0]?.cancel())
    await waitFor(() =>
      expect(result.current.runs.map(({ run }) => run.state).sort()).toEqual(["cancelled", "running"])
    )
  })

  it("keeps its rows current when it's read again", async () => {
    const { api, as, hooks, show, wrapper } = page("dana")
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useRuns(design))
    const rows = renderHook(() => result.current.runs.map((listed) => hooks.useWorkflow(listed.run)), { wrapper })
    expect(rows.result.current.map((row) => row.run?.step?.key)).toEqual(["legal"])
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lea"))
    await act(() => result.current.refresh())
    expect(result.current.runs[0]?.run.step?.key).toBe("client")
    expect(rows.result.current.map((row) => row.run?.step?.key)).toEqual(["client"])
  })

  it("leaves a new row to read its own run while the list is read again, or when that failed", async () => {
    const { api, as, hooks, show, wrapper, workflows, hold, unreachable } = page("dana")
    const first = await api.start({ ...design, flow: "client-sign-off", spot: "hero", approvers }, as("dana"))
    const second = await api.start({ ...design, flow: "client-sign-off", spot: "footer", approvers }, as("dana"))
    const { result } = await show(() => hooks.useRuns(design))
    const stepOn = (spot: string) => renderHook(() => hooks.useClientSignOff({ ...design, spot }), { wrapper }).result
    await api.respond({ decision: "approve", stepId: stepOf(first) }, as("lea"))
    const release = hold("list")
    act(() => workflows.refresh())
    const hero = stepOn("hero")
    await waitFor(() => expect(hero.current.run?.step?.key).toBe("client"))
    release()
    await waitFor(() => expect(result.current.runs.map(({ run }) => run.step?.key).sort()).toEqual(["client", "legal"]))
    await api.respond({ decision: "approve", stepId: stepOf(second) }, as("lea"))
    unreachable.add("list")
    act(() => workflows.refresh())
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "NETWORK_ERROR" }))
    const footer = stepOn("footer")
    await waitFor(() => expect(footer.current.run?.step?.key).toBe("client"))
  })

  it("gives a new row its run without another read when two lists agree on it", async () => {
    const { api, as, hooks, show, asked } = page("lea")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    await show(() => hooks.useWorkflowInbox())
    await show(() => hooks.useRuns(design))
    asked()
    const row = await show(() => hooks.useWorkflow({ ...design, flow: "client-sign-off" }))
    expect(row.result.current).toMatchObject({ run: { step: { key: "legal" } }, viewer: { canRespond: true } })
    expect(asked()).toEqual([])
  })

  it("leaves a new row to read its own run when two lists say different things about it", async () => {
    const { api, as, hooks, show } = page("lea")
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const inbox = await show(() => hooks.useWorkflowInbox())
    expect(inbox.result.current.items[0]?.run.step?.key).toBe("legal")
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lou"))
    const { result } = await show(() => hooks.useRuns(design))
    expect(result.current.runs[0]?.run.step?.key).toBe("client")
    const row = await show(() => hooks.useWorkflow({ ...design, flow: "client-sign-off" }))
    expect(row.result.current).toMatchObject({ run: { step: { key: "client" } }, viewer: { canRespond: false } })
  })

  it("is about one spot when it names one", async () => {
    const { hooks, show } = page("dana")
    const { result } = await show(() => hooks.useRuns({ ...design, spot: "hero" }))
    await act(() => result.current.startMany([{ flow: "quick-check", data: { pages: 1 } }]))
    await waitFor(() => expect(result.current.runs).toMatchObject([{ run: { spot: "hero", flow: "quick-check" } }]))
  })
})

describe("useWorkflowInbox", () => {
  it("has what's waiting, and approves many at once", async () => {
    const { api, as, hooks, show } = page("lea")
    const runs = Array.from({ length: 22 }, (_, index) => ({
      ...design,
      subjectId: `acme-${index}`,
      flow: "client-sign-off" as const,
      approvers
    }))
    await api.startMany({ runs }, as("dana"))
    const { result } = await show(() => ({ ...hooks.useWorkflowInbox(), badge: hooks.useWorkflowInboxCount() }))
    await waitFor(() => expect(result.current).toMatchObject({ count: 22, hasMore: true, badge: { count: 22 } }))
    expect(result.current.items).toHaveLength(20)
    await act(async () => result.current.loadMore())
    expect(result.current).toMatchObject({ hasMore: false })
    expect(result.current.items).toHaveLength(22)
    const stepIds = result.current.items.slice(0, 21).map(stepOf)
    await act(async () => {
      const answer = await result.current.approveMany({ stepIds: [...stepIds, "nope"], note: "All fine." })
      expect(answer?.results.map(({ ok }) => ok)).toEqual([...stepIds.map(() => true), false])
    })
    await waitFor(() => expect(result.current).toMatchObject({ count: 1, badge: { count: 1 } }))
    await waitFor(() => expect(result.current.items).toHaveLength(1))
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ state: "ready", error: null })
  })

  it("refuses many at once when the page showed someone else", async () => {
    const { api, as, hooks, show, session } = page("lea")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { result } = await show(() => hooks.useWorkflowInbox())
    session.userId = "lou"
    await act(async () => {
      const answer = await result.current.approveMany({ stepIds: result.current.items.map(stepOf) })
      expect(answer?.results).toMatchObject([{ ok: false, error: { code: "CONFLICT" } }])
    })
  })
})

describe("useRunHistory", () => {
  it("pages through what happened, the latest first, once there's a run", async () => {
    const { api, as, hooks, wrapper } = page("ada")
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const stepId = stepOf({ run })
    for (let time = 0; time < 10; time += 1) {
      await api.respond({ decision: "abstain", stepId }, as("lea"))
      await api.retract({ stepId }, as("lea"))
    }
    const { result, rerender } = renderHook((shown: { id: string } | null) => hooks.useRunHistory(shown), {
      wrapper,
      initialProps: null as { id: string } | null
    })
    await act(async () => result.current.loadMore())
    expect(result.current).toMatchObject({ state: "idle", entries: [], hasMore: false })
    rerender(run)
    await waitFor(() => expect(result.current).toMatchObject({ state: "ready", hasMore: true }))
    await act(async () => result.current.loadMore())
    expect(result.current.hasMore).toBe(false)
    expect(result.current.entries).toEqual((await api.history({ runId: run.id, limit: 50 }, as("ada"))).entries)
  })

  it("tells someone who only sees their own steps that the rest isn't theirs", async () => {
    const { api, as, hooks, show } = page({ userId: "cleo" })
    const cleo = [{ userId: "cleo" }]
    const started = await api.start({ ...design, flow: "client-sign-off", approvers: { client: cleo } }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    const { result } = await show(() => hooks.useRunHistory(started.run))
    expect(result.current).toMatchObject({ state: "error", error: { code: "FORBIDDEN" }, entries: [] })
  })
})

describe("useRunStatus and useRunStatuses", () => {
  it("say what's approved, in order, in as few calls as they can", async () => {
    const { api, as, hooks, wrapper, asked } = page("lea")
    const started = await api.start({ ...design, flow: "client-sign-off", version: "v1", approvers }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    await api.respond(
      { decision: "approve", stepId: stepOf(await api.get({ runId: started.run.id })) },
      { author: named(sam) }
    )
    const target = { ...design, flow: "client-sign-off", version: "v1" } as const
    const hidden = { ...target, subjectId: "globex-site" }
    const others = Array.from({ length: 60 }, (_, index) => ({ ...target, subjectId: `acme-${index}` }))
    const { result } = renderHook(
      () => ({ one: hooks.useRunStatus(target), many: hooks.useRunStatuses([hidden, target, ...others]) }),
      { wrapper }
    )
    expect(result.current).toMatchObject({ one: { approved: false, latest: null }, many: { state: "loading" } })
    await waitFor(() => expect(result.current.many.state).toBe("ready"))
    expect(result.current.one).toMatchObject({ approved: true, latest: { version: "v1" } })
    expect(result.current.many.statuses.slice(0, 3)).toMatchObject([
      null,
      { approved: true },
      { approved: false, latest: null }
    ])
    expect(result.current.many.statuses).toHaveLength(62)
    expect(asked()).toEqual(["statusMany", "statusMany", "statusMany"])
  })

  it("requests each status once and keeps repeated rows in order on refresh", async () => {
    const { hooks, show, sent } = page("lea")
    const target = { ...design, flow: "client-sign-off" } as const
    const hidden = { ...target, subjectId: "globex-site" }
    const { result } = await show(() => hooks.useRunStatuses([target, hidden, target]))
    await act(() => result.current.refresh())
    expect(sent.map(({ body }) => body)).toEqual([{ records: [target, hidden] }, { records: [target, hidden] }])
    expect(result.current.statuses).toMatchObject([{ approved: false }, null, { approved: false }])
  })

  it("say the same of a record the viewer can't see, alone or in a list", async () => {
    const { hooks, show } = page("lea")
    const hidden = { subjectType: "design", subjectId: "globex-site", flow: "client-sign-off" } as const
    const many = await show(() => hooks.useRunStatuses([hidden]))
    expect(many.result.current).toMatchObject({ state: "ready", error: null, statuses: [null] })
    const one = await show(() => hooks.useRunStatus(hidden))
    expect(one.result.current).toMatchObject({ state: "ready", error: null, approved: false, latest: null })
  })

  it("have nothing to say about an empty list", () => {
    const { hooks, wrapper, asked } = page("lea")
    const { result } = renderHook(() => hooks.useRunStatuses([]), { wrapper })
    expect(result.current).toMatchObject({ state: "idle", statuses: [] })
    expect(asked()).toEqual([])
  })
})

describe("useFlowPreview", () => {
  it("shows who a run would ask, once there's something to preview", async () => {
    const { hooks, wrapper } = page("dana")
    const input = { ...design, flow: "client-sign-off", approvers } as const
    const { result, rerender } = renderHook((shown: typeof input | null) => hooks.useFlowPreview(shown), {
      wrapper,
      initialProps: null as typeof input | null
    })
    expect(result.current).toMatchObject({ state: "idle", preview: null })
    rerender(input)
    await waitFor(() => expect(result.current.state).toBe("ready"))
    expect(result.current.preview).toMatchObject({
      state: "approved",
      steps: [{ key: "legal", people: [{ userId: "lea" }, { userId: "lou" }] }, { key: "client" }]
    })
  })
})

describe("useManagedRuns", () => {
  it("lists an organization's runs, and puts them right", async () => {
    const { api, as, hooks, show } = page("ada")
    await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const { run } = await api.start({ ...design, flow: "quick-check", data: { pages: 1 } }, as("dana"))
    const { result } = await show(() => hooks.useManagedRuns({ open: true }))
    expect(result.current.runs).toHaveLength(2)
    await act(async () => {
      expect(await result.current.cancel({ runId: run.id, note: "A duplicate." })).toMatchObject({ state: "cancelled" })
    })
    await waitFor(() => expect(result.current.runs).toMatchObject([{ run: { flow: "client-sign-off" } }]))
    await act(async () => {
      expect(await result.current.extend({ runId: run.id, validUntil: new Date(Date.now() + 1000) })).toBeNull()
    })
    expect(result.current.writeError).toMatchObject({ code: "CLOSED" })
  })

  it("extends an approval, and finds what waits on a check", async () => {
    const { api, as, hooks, show } = page("ada")
    const until = new Date(Date.now() + 10 * day * 1000)
    const started = await api.start(
      { ...design, flow: "quick-check", data: { pages: 1 }, validUntil: until },
      {
        author: { type: "user", userId: "dana" }
      }
    )
    const next = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("dana"))
    await api.respond({ decision: "approve", stepId: stepOf(next) }, as("lea"))
    const { result } = await show(() => hooks.useManagedRuns())
    const later = new Date(until.getTime() + day * 1000)
    await act(async () => {
      expect((await result.current.extend({ runId: started.run.id, validUntil: later }))?.validUntil).toEqual(later)
    })
    const waiting = await show(() => hooks.useManagedRuns({ check: "brand" }))
    expect(waiting.result.current).toMatchObject({ state: "ready", runs: [], hasMore: false })
  })
})

describe("useManagedRuns, for a run that needs an admin", () => {
  it("asks someone else, reminds them, and decides for them", async () => {
    const { api, as, events, hooks, show } = page("ada")
    const { run } = await api.start({ ...design, flow: "client-sign-off", approvers }, as("dana"))
    const stepId = stepOf({ run })
    const { result } = await show(() => hooks.useManagedRuns())
    await act(async () => {
      const asked = await result.current.reassign({ stepId, from: { userId: "lea" }, to: { userId: "mia" } })
      expect(asked?.step?.waitingOn?.people).toMatchObject([{ userId: "lou" }, { userId: "mia" }])
      expect((await result.current.remind({ stepId }))?.id).toBe(run.id)
      expect(await result.current.remind({ stepId })).toBeNull()
    })
    expect(result.current.writeError).toMatchObject({ code: "RATE_LIMITED" })
    expect(events("assignment.reminded")).toHaveLength(1)
    await act(async () => {
      const decided = await result.current.override({ stepId, decision: "approve", to: "approved", note: "Urgent." })
      expect(decided?.state).toBe("approved")
    })
    expect(result.current.writeError).toBeNull()
  })
})

describe("useOrganizationHistory", () => {
  it("pages through what happened to an organization's runs", async () => {
    const { api, as, hooks, show } = page("ada")
    await api.startMany(
      {
        runs: Array.from({ length: 12 }, (_, index) => ({
          ...design,
          flow: "client-sign-off" as const,
          spot: `spot-${index}`,
          approvers
        }))
      },
      as("dana")
    )
    const { result } = await show(() => hooks.useOrganizationHistory())
    expect(result.current).toMatchObject({ state: "ready", hasMore: true })
    expect(result.current.entries).toHaveLength(20)
    await act(async () => result.current.loadMore())
    expect(result.current.entries).toHaveLength(24)
    expect(result.current.hasMore).toBe(false)
    expect(result.current.entries[23]).toMatchObject({ type: "run.started", run: { name: "Client sign-off" } })
    const none = await show(() => hooks.useOrganizationHistory({ to: new Date(0) }))
    expect(none.result.current).toMatchObject({ state: "ready", entries: [], hasMore: false })
  })
})

describe("an organization's flows", () => {
  const definition = { name: "Own", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
  function orgPage(userId: UserId) {
    const server = browser(
      appFlows,
      { userId },
      {
        subjects: {
          design: { flows: ["client-sign-off"], orgFlows: true, canStart: () => true },
          invoice: { flows: ["quick-check"] }
        }
      }
    )
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={server.client}>{children}</BetterAppsProvider>
    )
    return { ...server, wrapper, hooks: createWorkflowsRepository<typeof server.app>().views }
  }

  it("are made, changed and removed, and say what's wrong with one", async () => {
    const { hooks, wrapper } = orgPage("ada")
    const { result } = renderHook(() => hooks.useOrganizationFlows(), { wrapper })
    await waitFor(() => expect(result.current).toMatchObject({ state: "ready", flows: [] }))
    const steps = [{ key: "legal", requires: [{ group: "nobody" }] }]
    await act(async () => {
      const bad = { key: "own", subjectTypes: ["design"], definition: { name: "Own", steps } } as const
      expect(await result.current.create(bad)).toBeNull()
    })
    expect(result.current.writeError).toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ path: ["definition", "steps", 0] }]
    })
    await act(() => result.current.create({ key: "own", subjectTypes: ["design"], definition }))
    await waitFor(() => expect(result.current.flows).toMatchObject([{ key: "own", enabled: true }]))
    expect(result.current.writeError).toBeNull()
    await act(async () => {
      const flow = await result.current.get("own")
      expect(flow?.definition).toEqual(definition)
      await result.current.update({ flow: "own", ifVersion: flow?.version, enabled: false })
    })
    await waitFor(() => expect(result.current.flows).toMatchObject([{ enabled: false, version: 2 }]))
    await act(async () => expect(await result.current.remove({ flow: "own" })).toBe(true))
    await waitFor(() => expect(result.current.flows).toEqual([]))
    // Someone else may have removed it first, which leaves nothing to do.
    await act(async () => expect(await result.current.remove({ flow: "own" })).toBe(true))
    expect(result.current.writeError).toBeNull()
    await act(async () => expect(await result.current.get("own")).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "NOT_FOUND" })
  })

  it("ignores a late lookup error after a successful flow creation", async () => {
    const { hooks, wrapper, hold, answered } = orgPage("ada")
    const { result } = renderHook(() => hooks.useOrganizationFlows(), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    const release = hold("getFlow")
    await act(async () => {
      const first = result.current.get("missing")
      await waitFor(() => expect(answered).toContain("getFlow"))
      const created = await result.current.create({ key: "own", subjectTypes: ["design"], definition })
      release()
      expect(created).toMatchObject({ key: "own" })
      expect(await first).toBeNull()
    })
    expect(result.current.writeError).toBeNull()
  })

  it("say nothing of an earlier mistake once another is read", async () => {
    const { api, as, hooks, wrapper } = orgPage("ada")
    await api.createFlow({ key: "own", subjectTypes: ["design"], definition }, as("ada"))
    const { result } = renderHook(() => hooks.useOrganizationFlows(), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    await act(() => result.current.create({ key: "own", subjectTypes: ["design"], definition }))
    expect(result.current.writeError).toMatchObject({ code: "TAKEN" })
    await act(() => result.current.get("own"))
    expect(result.current.writeError).toBeNull()
  })

  it("take a record through `useWorkflow`", async () => {
    const { api, as, hooks, wrapper } = orgPage("dana")
    await api.createFlow({ key: "own", subjectTypes: ["design"], definition }, as("ada"))
    const { result } = renderHook(() => hooks.useWorkflow({ ...design, flow: "own" }), { wrapper })
    await waitFor(() => expect(result.current.viewer.canStart).toBe(true))
    await act(async () => {
      const run = await result.current.start({ data: { pages: 3 } })
      expect(run).toMatchObject({ name: "Own", data: { pages: 3 }, step: { key: "legal" } })
    })
    expect(result.current.run?.state).toBe("running")
  })

  it("are only for the records that can have them, and leave the app's own as they were", () => {
    const { hooks } = orgPage("ada")
    type Target = Parameters<typeof hooks.useWorkflow>[0]
    expectTypeOf<{ subjectType: "invoice"; subjectId: string; flow: string }>().not.toExtend<Target>()
    const own = () => hooks.useWorkflow({ ...design, flow: "client-sign-off" })
    expectTypeOf<NonNullable<ReturnType<typeof own>["run"]>["flow"]>().toEqualTypeOf<"client-sign-off">()
    const closed = createWorkflowsRepository<ReturnType<typeof browser<typeof appFlows>>["app"]>().views
    // @ts-expect-error This app has no flow by that name, and its organizations can't make one.
    const unknown = () => closed.useWorkflow({ ...design, flow: "own" })
    expectTypeOf(unknown).toBeFunction()
  })
})

describe("createWorkflowsRepository", () => {
  it("has the same hooks each time they're asked for, and nothing else", () => {
    const { hooks } = page("lea")
    expect(hooks.useClientSignOff).toBe(hooks.useClientSignOff)
    expect("then" in hooks).toBe(false)
    expect(Reflect.get(hooks, "then")).toBeUndefined()
  })

  it("types each flow's hook from the app", () => {
    const { hooks } = page("lea")
    type SignOff = ReturnType<typeof hooks.useClientSignOff>
    type Quick = ReturnType<typeof hooks.useQuickCheck>
    type StepKey<Result extends { run: { step: { key: string } | null } | null }> = NonNullable<
      NonNullable<Result["run"]>["step"]
    >["key"]
    expectTypeOf<StepKey<SignOff>>().toEqualTypeOf<"legal" | "client" | "starter">()
    expectTypeOf<StepKey<Quick>>().toEqualTypeOf<"designer" | "legal" | "starter">()
    expectTypeOf<NonNullable<Quick["run"]>["data"]>().toEqualTypeOf<{ pages: number } | null>()
    expectTypeOf<Parameters<Quick["start"]>[0]["data"]>().toEqualTypeOf<{ pages: number }>()
    expectTypeOf<Parameters<SignOff["start"]>[0]["approvers"]>().toHaveProperty("client")
    expectTypeOf<Parameters<Quick["start"]>[0]>().not.toHaveProperty("validUntil")
    expectTypeOf<keyof typeof hooks>().toEqualTypeOf<
      | "useClientSignOff"
      | "useQuickCheck"
      | "useWorkflow"
      | "useRuns"
      | "useWorkflowInbox"
      | "useWorkflowInboxCount"
      | "useRunHistory"
      | "useRunStatus"
      | "useRunStatuses"
      | "useFlowPreview"
      | "useManagedRuns"
      | "useOrganizationFlows"
      | "useOrganizationHistory"
    >()
  })

  it("takes any flow when the app's type doesn't say which it has", () => {
    type Untyped = ReturnType<typeof createWorkflowsRepository<BetterApp>>["views"]
    const { app } = browser(flows as Record<string, Flow>, { userId: "lea" })
    type Loose = ReturnType<typeof createWorkflowsRepository<typeof app>>["views"]
    const any = { ...design, flow: "any" } as const
    expectTypeOf<Untyped["useWorkflow"]>().toBeCallableWith(any)
    expectTypeOf<Untyped["useManagedRuns"]>().toBeCallableWith({ check: "brand" })
    const useAny = (hooks: Untyped, loose: Loose) => [hooks.useWorkflow(any), loose.useWorkflow(any)] as const
    type Start = ReturnType<typeof useAny>[number]["start"]
    expectTypeOf<Start>().toBeCallableWith()
    expectTypeOf<Start>().toBeCallableWith({ data: { pages: 3 }, approvers: { client: [sam] } })
    type SpotStart = Parameters<ReturnType<Loose["useRuns"]>["startMany"]>[0][number]
    expectTypeOf<{ flow: string; spot: string; data: { pages: number } }>().toExtend<SpotStart>()
  })

  it("needs nothing to start a flow that takes nothing", () => {
    const { app } = browser(flows, { userId: "lea" })
    type Hooks = ReturnType<typeof createWorkflowsRepository<typeof app>>["views"]
    type Host = ReturnType<Hooks["useHostApproval"]>
    expectTypeOf<Host["start"]>().toBeCallableWith()
  })
})
