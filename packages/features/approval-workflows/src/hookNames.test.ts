import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { setup } from "../test/app.js"
import { flowOfHook, hookNameOf, type HookNameOf } from "./hookNames.js"

const flow = { name: "Any", steps: [{ key: "one", requires: [{ group: "legal" }] }] } as const

describe("a flow's own hook", () => {
  it.each([
    ["design-approval", "useDesignApproval"],
    ["review", "useReview"],
    ["step2-of-a-review", "useStep2OfAReview"]
  ])("for %s is %s, and says which flow it's for", (key, hook) => {
    expect(hookNameOf(key)).toBe(hook)
    expect(flowOfHook(hook)).toBe(key)
  })

  it("has the same name in the types", () => {
    expectTypeOf<HookNameOf<"design-approval" | "review">>().toEqualTypeOf<"useDesignApproval" | "useReview">()
    expectTypeOf<HookNameOf<"step2-of-a-review">>().toEqualTypeOf<"useStep2OfAReview">()
  })

  it("can't take the name of a hook every app has", () => {
    expect(() => setup({ runs: flow })).toThrow("its hook would be `useRuns`")
    expect(() => setup({ "workflow-inbox-count": flow })).toThrow("needs another key")
  })

  it("can't share its name with another flow's", () => {
    expect(() => setup({ step2: flow, "step-2": flow })).toThrow('The flow "step-2" must have a key')
  })
})
