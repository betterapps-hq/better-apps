import { expect, it, vi } from "vite-plus/test"
import { coordinate } from "./coordinator.js"

const client = vi.hoisted(() => ({
  on: vi.fn<() => void>(),
  connect: vi.fn<() => Promise<void>>(),
  isOpen: false,
  get: vi.fn<(key: string) => Promise<string | null>>(),
  set: vi.fn<(key: string, owner: string) => Promise<string | null>>(),
  eval: vi.fn<(script: string, args: { keys: string[]; arguments: string[] }) => Promise<number>>()
}))
vi.mock("redis", () => ({ createClient: () => client }))
it("writes and sends under the same lease, then releases only the lock it holds", async () => {
  const room = coordinate("example.org", "test")
  client.set.mockResolvedValueOnce(null).mockResolvedValue("OK")
  client.get.mockResolvedValue(null)
  client.eval.mockResolvedValue(1)
  const deliver = vi.fn<(value: number) => Promise<void>>(async () => undefined)
  expect(await room("abc", (state) => state.entries.push(["ref", "invoice"]), deliver)).toBe(1)
  const owner = client.set.mock.lastCall![1]
  expect(client.eval.mock.calls[0][1]).toEqual({
    keys: ["presence:{abc}:lock", "presence:{abc}:data"],
    arguments: [owner, JSON.stringify({ entries: [["ref", "invoice"]], sockets: [] })]
  })
  expect(deliver).toHaveBeenCalledWith(1)
  expect(client.eval.mock.lastCall![1]).toEqual({ keys: ["presence:{abc}:lock"], arguments: [owner] })
  client.get.mockResolvedValue('{"entries":[["ref","invoice"]],"sockets":[]}')
  client.eval.mockResolvedValueOnce(0)
  await expect(room("abc", (state) => state.entries.length, deliver)).rejects.toThrow("room changed")
  expect(deliver).toHaveBeenCalledOnce()
})
