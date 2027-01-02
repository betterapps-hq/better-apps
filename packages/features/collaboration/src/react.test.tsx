// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { createCollaborationClient } from "./client.js"
import { useCollaboration, useDocument } from "./react.js"
import { schemaBytes } from "./schema.js"
import { counter, frames, join, tags } from "./wire.js"
import { documentOf, text } from "./yjs.js"
it("shares a connection across hooks and releases it when both unmount", async () => {
  const socket = {
    send: vi.fn<(data: Uint8Array) => void>(),
    close: vi.fn<() => void>(),
    onmessage: undefined as undefined | ((e: { data: unknown }) => void)
  }
  const factory = vi.fn<() => WebSocket>(() => socket as unknown as WebSocket)
  const sharedFields = { title: text() }
  const client = createCollaborationClient({
    subjects: { page: { sharedFields, presence: true } },
    connect: async () => ({ ticket: "single", url: "ws://localhost" }),
    socket: factory
  })
  const record = client.record({ subjectType: "page", subjectId: "p" })
  const doc = documentOf(record)
  const people = renderHook(() => useCollaboration(record))
  const document = renderHook(() => useDocument(record, doc))
  await act(async () => {
    await Promise.resolve()
  })
  expect(factory).toHaveBeenCalledOnce()
  const generation = "f0".repeat(16)
  act(() => {
    socket.onmessage!({
      data: JSON.stringify({
        type: "welcome",
        generation,
        id: 1,
        ttl: 60000,
        presence: 1,
        active: 1,
        watching: false,
        color: null,
        canEdit: false,
        observer: true,
        schema: [...schemaBytes(sharedFields)]
      })
    })
    socket.onmessage!({
      data: JSON.stringify({
        type: "roster",
        members: [{ id: 2, name: "Ada", person: "ada", color: "rose", state: {} }]
      })
    })
  })
  expect(people.result.current.others[0]?.name).toBe("Ada")
  expect(document.result.current.state).toBe("loading")
  expect(() => record.update({ away: true })).toThrow("disabled")
  people.unmount()
  expect(socket.close).not.toHaveBeenCalled()
  act(() => {
    const body = join(Uint8Array.of(0), counter(0n), new Uint8Array(24), Uint8Array.of(0, 0))
    for (const frame of frames({ tag: tags.base, body }, generation)) {
      socket.onmessage!({ data: frame.buffer })
    }
  })
  expect(document.result.current).toMatchObject({ state: "saved", canEdit: false })
  document.unmount()
  await Promise.resolve()
  expect(socket.close).toHaveBeenCalledOnce()
  client.dispose()
})
