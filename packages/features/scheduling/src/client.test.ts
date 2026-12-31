import { createBetterAppsClient } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createSchedulingClient } from "./client.js"
import { schedulingHttp } from "./http.js"

it("sends an identical write only once after a reset even when the cancelled write finishes late", async () => {
  let release = (): void => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const fetch = vi.fn<() => Promise<Response>>(async () => {
    await held
    return new Response(null, { status: 204 })
  })
  const client = createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch })
  const scheduling = createSchedulingClient(client)
  const remove = () => scheduling.write("deleteSchedule", { scheduleId: "evenings" })

  const cancelled = remove()
  scheduling.reset()
  fetch.mockClear()
  const current = remove()
  await expect(cancelled).rejects.toMatchObject({ code: "ABORTED" })
  const repeat = remove()
  release()
  await Promise.all([current, repeat])

  expect(fetch).toHaveBeenCalledTimes(1)
})
