// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { inv1, secret } from "../test/app"
import { browser, pick } from "../test/browser"
import { attachmentsRepository, useDraftAttachments, useUpload } from "./react"

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

function rendered(userId: "bob" | "cy" = "bob", extra: Parameters<typeof browser>[1] = {}) {
  const view = browser(userId, extra)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={view.client}>{children}</BetterAppsProvider>
  )
  return { ...view, wrapper }
}

describe("attachments hooks", () => {
  // Runs even after a test times out, so one that hangs with a faked clock doesn't fail the tests after it.
  afterEach(() => void vi.useRealTimers())

  it("load a record's files, and take one off", async () => {
    const { upload, wrapper } = rendered()
    const { file } = await upload("bob", inv1)
    const { result } = renderHook(() => attachmentsRepository.views.useAttachments(inv1), { wrapper })
    expect(result.current.state).toBe("loading")
    await waitFor(() => expect(result.current.state).toBe("ready"))
    expect(result.current.files.map((entry) => entry.id)).toEqual([file.id])
    await act(async () => {
      await result.current.detach(file.id)
    })
    expect(result.current.files).toEqual([])
    expect(result.current.isPending(file.id)).toBe(false)
    expect(result.current.writeError).toBeNull()
  })

  it("report a refused change until the next one", async () => {
    const { upload, wrapper } = rendered("cy")
    const { file } = await upload("bob", inv1)
    const { result } = renderHook(() => attachmentsRepository.views.useAttachments(inv1), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    await act(async () => {
      await result.current.detach(file.id)
    })
    expect(result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
    await act(async () => {
      await result.current.reorder([file.id])
    })
    expect(result.current.writeError).toBeNull()
  })

  async function pendingDetach() {
    const { upload, wrapper, holdAnswer, answered } = rendered("cy")
    const { file } = await upload("bob", inv1)
    const { result, rerender } = renderHook(
      (subjectId) => attachmentsRepository.views.useAttachments({ subjectType: "invoice", subjectId }),
      {
        wrapper,
        initialProps: "inv-1"
      }
    )
    await waitFor(() => expect(result.current.state).toBe("ready"))
    const release = holdAnswer("detach")
    let detaching!: Promise<void>
    act(() => {
      detaching = result.current.detach(file.id)
    })
    await waitFor(() => expect(answered).toContain("detach"))
    const finish = () =>
      act(async () => {
        release()
        await detaching
      })
    return { file, result, rerender, finish }
  }

  it("ignore a refused detach that arrives after a successful reorder", async () => {
    const { file, result, finish } = await pendingDetach()
    await act(async () => {
      expect(await result.current.reorder([file.id])).toBeUndefined()
    })
    expect(result.current.writeError).toBeNull()
    await finish()
    expect(result.current.files.map((entry) => entry.id)).toEqual([file.id])
    expect(result.current.writeError).toBeNull()
  })

  it("ignore a refused detach after switching invoices", async () => {
    const { result, rerender, finish } = await pendingDetach()
    rerender("inv-2")
    await waitFor(() => expect(result.current.state).toBe("ready"))
    await finish()
    expect(result.current.writeError).toBeNull()
  })

  it("upload onto a record and show each upload", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(
      () => ({ upload: useUpload(inv1), files: attachmentsRepository.views.useAttachments(inv1) }),
      { wrapper }
    )
    await act(async () => {
      await result.current.upload.upload([pick("a"), pick("b", "b.txt")])
    })
    expect(result.current.upload.uploads.map((upload) => [upload.name, upload.state])).toEqual([
      ["notes.txt", "done"],
      ["b.txt", "done"]
    ])
    await waitFor(() => expect(result.current.files.files).toHaveLength(2))
    act(() => result.current.upload.dismiss(result.current.upload.uploads.map((upload) => upload.id)))
    expect(result.current.upload.uploads).toEqual([])
  })

  it("upload drafts, then attach them once the record is saved", async () => {
    const { wrapper, count } = rendered()
    const { result } = renderHook(
      () => ({
        drafts: useDraftAttachments("invoice"),
        files: attachmentsRepository.views.useAttachments({ subjectType: "invoice", subjectId: "inv-2" })
      }),
      { wrapper }
    )
    await act(async () => {
      await result.current.drafts.add([pick("keep"), pick("drop", "drop.txt")])
    })
    expect(result.current.drafts.busy).toBe(false)
    const dropped = result.current.drafts.uploads[1]?.id as string
    act(() => result.current.drafts.remove(dropped))
    expect(result.current.drafts.uploads.map((upload) => upload.name)).toEqual(["notes.txt"])
    await act(async () => {
      await result.current.drafts.attachTo("inv-2")
    })
    expect(result.current.drafts.uploads).toEqual([])
    await waitFor(() => expect(result.current.files.files.map((file) => file.name)).toEqual(["notes.txt"]))
    await waitFor(async () => expect(await count("attachments.file")).toBe(1))
  })

  it("clear drafts, deleting the ones that finished", async () => {
    const { wrapper, count } = rendered()
    const { result } = renderHook(() => useDraftAttachments("invoice"), { wrapper })
    await act(async () => {
      await result.current.add([pick("a")])
    })
    act(() => result.current.clear())
    expect(result.current.uploads).toEqual([])
    await waitFor(async () => expect(await count("attachments.file")).toBe(0))
  })

  it("load the limits for a picker", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => attachmentsRepository.useAttachmentSettings({ subjectType: "invoice" }), {
      wrapper
    })
    await waitFor(() => expect(result.current.data?.maxFiles).toBe(3))
    const failed = renderHook(
      () => attachmentsRepository.useAttachmentSettings({ subjectType: "ticket" as "invoice" }),
      { wrapper }
    )
    await waitFor(() => expect(failed.result.current.error).toMatchObject({ code: "INVALID_INPUT" }))
  })
})

it("clears a previous settings refusal when the record changes", async () => {
  const { wrapper } = rendered()
  const view = renderHook((id: string) => attachmentsRepository.useAttachmentSettings({ subjectType: id }), {
    wrapper,
    initialProps: "ticket"
  })
  await waitFor(() => expect(view.result.current.error).toBeTruthy())
  view.rerender("invoice")
  expect(view.result.current.error).toBeNull()
  await waitFor(() => expect(view.result.current.data).toBeTruthy())
})

it("renews signed links while a repository file list is visible", async () => {
  const { wrapper, requests, upload, client } = rendered("bob", { secret, downloadTtl: 120 })
  await upload("bob", inv1)
  await attachmentsRepository.endpoints.attachmentFiles.run(client, inv1)
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
  const view = renderHook(() => attachmentsRepository.useAttachmentFiles(inv1), { wrapper })
  try {
    expect(view.result.current.data?.[0]?.urlExpiresAt).toBeTruthy()
    const loads = () => requests.filter((name) => name === "listFiles").length
    const first = loads()
    const expiry = new Date(view.result.current.data?.[0]?.urlExpiresAt ?? "").getTime()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(expiry - Date.now() - 61_000)
    })
    expect(loads()).toBe(first)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(loads()).toBe(first + 1)
  } finally {
    view.unmount()
    vi.useRealTimers()
  }
})
