import { expect, it, vi } from "vite-plus/test"
import type { createMiddleware } from "../test/standIns/start"

const demoReady = vi.hoisted(() => vi.fn<() => Promise<void>>())

vi.mock("./demo/demo.server", () => ({ demoReady }))

it("waits for the sample café before it answers anything", async () => {
  const { startInstance } = await import("./start")
  const { requestMiddleware } = await startInstance.getOptions()
  const waits = requestMiddleware?.at(-1) as unknown as ReturnType<typeof createMiddleware>
  const order: string[] = []
  demoReady.mockImplementation(async () => void order.push("ready"))
  await waits.run?.({ next: async () => void order.push("answers"), context: {} as never })
  expect(order).toEqual(["ready", "answers"])
})
