import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { newFormContent, type FormContent } from "../forms/formContent"
import { DraftKeeper } from "./DraftKeeper"

const at = (seconds: number) => new Date(seconds * 1000)
const content = newFormContent()
const named = (name: string) => ({ ...content, name })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function start() {
  const keep = vi.fn<(draft: FormContent, basedOn: Date) => Promise<Date>>(
    async (_draft, basedOn) => new Date(basedOn.getTime() + 1000)
  )
  return { keep, keeper: new DraftKeeper({ draft: named("One"), updatedAt: at(1) }, keep) }
}

it("saves once someone stops typing", async () => {
  const { keep, keeper } = start()
  keeper.change(() => named("Tw"))
  await vi.advanceTimersByTimeAsync(400)
  keeper.change(() => named("Two"))
  expect(keeper.getState().status).toBe("saving")
  await vi.advanceTimersByTimeAsync(600)
  expect(keep.mock.calls).toEqual([[named("Two"), at(1)]])
  expect(keeper.getState().status).toBe("saved")
})

it("does nothing about a change that changes nothing", async () => {
  const { keep, keeper } = start()
  const heard = vi.fn<() => void>()
  const stop = keeper.subscribe(heard)
  keeper.change((draft) => draft)
  expect(heard).not.toHaveBeenCalled()
  keeper.change(() => named("Two"))
  expect(heard).toHaveBeenCalledOnce()
  stop()
  await keeper.save()
  expect(heard).toHaveBeenCalledOnce()
  expect(keep).toHaveBeenCalledOnce()
})

it("saves what’s typed while it saves right after, based on that", async () => {
  const { keep, keeper } = start()
  keeper.change(() => named("Two"))
  const saving = keeper.save()
  keeper.change(() => named("Three"))
  expect(await saving).toBe(true)
  expect(keep.mock.calls).toEqual([
    [named("Two"), at(1)],
    [named("Three"), at(2)]
  ])
})

it("keeps what couldn’t be saved, for the next try", async () => {
  const { keep, keeper } = start()
  keep.mockRejectedValueOnce("offline")
  keeper.change(() => named("Two"))
  expect(await keeper.save()).toBe(false)
  expect(keeper.getState()).toMatchObject({ status: "failed", error: new Error("offline"), draft: named("Two") })
  expect(await keeper.save()).toBe(true)
})

it("takes what the server has, unless someone here is ahead of it", async () => {
  const { keeper } = start()
  keeper.take({ draft: named("Old"), updatedAt: at(0) })
  expect(keeper.getState().draft.name).toBe("One")
  keeper.take({ draft: named("Two"), updatedAt: at(5) })
  expect(keeper.getState().draft.name).toBe("Two")
  keeper.change(() => named("Mine"))
  keeper.take({ draft: named("Theirs"), updatedAt: at(9) })
  expect(keeper.getState().draft.name).toBe("Mine")
})
