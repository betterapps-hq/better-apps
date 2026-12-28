// Another system on this computer, which the app's webhooks can go to.
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { verifyWebhook, type WebhookEvent } from "@better-apps/webhooks/verify"

export interface Receiver {
  url: string
  /** The requests it got, the first one first. */
  requests: Request[]
  /** What it answers from now on. */
  answerWith(status: number): void
  /** Reads what it got as someone with this secret would, which fails when it isn't signed with it. */
  read(secret: string): Promise<WebhookEvent[]>
  close(): Promise<void>
}

export async function startReceiver(): Promise<Receiver> {
  const requests: Request[] = []
  let status = 200
  const server = createServer(async (incoming, response) => {
    const parts: Uint8Array[] = []
    for await (const part of incoming) {
      parts.push(part as Uint8Array)
    }
    const headers = new Headers(incoming.headers as Record<string, string>)
    requests.push(new Request(url, { method: "POST", headers, body: Buffer.concat(parts) }))
    response.writeHead(status).end(status === 200 ? "ok" : "not now")
  })
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve))
  const url = `http://localhost:${(server.address() as AddressInfo).port}/webhooks`
  return {
    url,
    requests,
    answerWith: (next) => void (status = next),
    read: async (secret) => Promise.all(requests.map(async (request) => verifyWebhook(request.clone(), secret))),
    close: async () => new Promise((resolve) => server.close(() => resolve()))
  }
}
