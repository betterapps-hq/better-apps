// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, signed in as one of
// the test users, and the attachments client on top of it, whose uploads go to the feature's routes or to storage.
import { createBetterAppsClient } from "better-apps/client"
import { createAttachmentsClient, type TransportRequest } from "../src/client.js"
import { attachmentsHttp } from "../src/http.js"
import type { AttachmentsOptions } from "../src/index.js"
import { setup, type UserId } from "./app.js"

/** The action a request calls, so a test can name it as the code does. */
function actionAt(method: string, url: string): string {
  const path = new URL(url).pathname.replace("/api/apps/attachments", "") || "/"
  const found = Object.entries(attachmentsHttp).find(
    ([, http]) => http.method === method && new RegExp(`^${http.path.replace(/:\w+/g, "[^/]+")}$`).test(path)
  )
  return found?.[0] ?? `${method} ${path}`
}

export function browser(
  userId: UserId | null = "bob",
  extra: Partial<AttachmentsOptions> = {},
  { signedUploads = false } = {}
) {
  const server = setup(extra, { signedUploads })
  const { app, identity } = server
  const requests: string[] = []
  // Actions the server has answered, whether or not the answer reached the browser yet.
  const answered: string[] = []
  // Calls to a held action wait until it's let go, so a test can make the server answer late: before the server reads,
  // or with an answer it already read, which arrives late.
  const held = new Map<string, Promise<void>>()
  const heldAnswers = new Map<string, Promise<void>>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { attachments: attachmentsHttp },
    fetch: async (url, init) => {
      const action = actionAt(init.method ?? "GET", url)
      requests.push(action)
      await held.get(action)
      const headers = new Headers(init.headers)
      for (const [name, value] of Object.entries(userId ? identity.headers(userId) : {})) {
        headers.set(name, value)
      }
      const response = await app.handler(new Request(url, { ...init, headers }))
      answered.push(action)
      await heldAnswers.get(action)
      return response
    }
  })
  const progress: number[] = []
  // Bytes go where the server said, half then all of them, so progress shows. A stalled send waits until it's aborted.
  let stall = false
  const transport = async (request: TransportRequest) => {
    request.onProgress(Math.floor(request.body.size / 2))
    progress.push(Math.floor(request.body.size / 2))
    if (stall) {
      await new Promise((_, reject) =>
        request.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
      )
    }
    const response = await server.send(
      { url: request.url, headers: request.headers },
      new Uint8Array(await request.body.arrayBuffer())
    )
    request.onProgress(request.body.size)
    return { status: response.status }
  }
  const holder = (waits: Map<string, Promise<void>>) => (action: string) => {
    let release: () => void = () => undefined
    waits.set(
      action,
      new Promise<void>((resolve) => {
        release = resolve
      })
    )
    return () => {
      waits.delete(action)
      release()
    }
  }
  return {
    ...server,
    client,
    attachments: createAttachmentsClient(client, { transport }),
    requests,
    answered,
    progress,
    hold: holder(held),
    holdAnswer: holder(heldAnswers),
    stallUploads: (on: boolean) => {
      stall = on
    }
  }
}

/** A file as a browser's file picker gives it. */
export function pick(body: string, name = "notes.txt", type = "text/plain"): File {
  return new File([body], name, { type })
}
