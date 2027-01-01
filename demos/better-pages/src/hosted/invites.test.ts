import { beforeEach, expect, it, vi } from "vite-plus/test"
import { inviteSamples } from "./invites.server"

const { query, release, add, list } = vi.hoisted(() => ({
  query: vi.fn<(sql: string) => Promise<unknown>>(),
  release: vi.fn<() => void>(),
  add: vi.fn<() => Promise<void>>(),
  list: vi.fn<() => Promise<unknown[]>>()
}))
vi.mock("./database.server", () => ({ pool: { connect: async () => ({ query, release }) } }))
vi.mock("../spaces/links.server", () => ({ addLink: add, listSpaceLinks: list, invitationOf: (link: unknown) => link }))

beforeEach(() => {
  vi.resetAllMocks()
  query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ name: "Open day" }] })
})
it("keeps a rotated link and creates only the roles that have no link", async () => {
  query.mockResolvedValueOnce({ rowCount: 1 })
  list.mockResolvedValue([{ role: "viewer", enabled: false }])
  await inviteSamples()
  const owner = { orgId: "open-day", userId: "demo-ada", roles: ["owner"] }
  const space = { id: "open-day", name: "Open day" }
  expect(add.mock.calls).toEqual([
    [owner, space, "writer"],
    [owner, space, "commenter"]
  ])
  expect(query).toHaveBeenLastCalledWith("COMMIT")
  expect(release).toHaveBeenCalledOnce()
})
it("leaves an existing sample space untouched on a second release", async () => {
  query.mockResolvedValueOnce({ rowCount: 0 })
  await inviteSamples()
  expect(list).not.toHaveBeenCalled()
  expect(add).not.toHaveBeenCalled()
  expect(query).toHaveBeenLastCalledWith("COMMIT")
})
it("allows another attempt when the link service was unavailable", async () => {
  query.mockResolvedValueOnce({ rowCount: 1 })
  list.mockResolvedValue([])
  add.mockRejectedValueOnce(new Error("Offline"))
  await expect(inviteSamples()).rejects.toThrow("Offline")
  expect(query).toHaveBeenLastCalledWith("ROLLBACK")
  expect(release).toHaveBeenCalledOnce()
})
