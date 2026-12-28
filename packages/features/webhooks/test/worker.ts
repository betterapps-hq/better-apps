// A Worker that does what webhooks does on Cloudflare: it starts the feature, sends a request, and checks one.
import { webhooks } from "../src/index.js"
import { SendError } from "../src/sendError.js"
import { createWorkersSend } from "../src/sendFromWorkers.js"
import { createSecret, sign } from "../src/signature.js"
import { standardWebhooks } from "../src/sources.js"
import { verifyWebhook } from "../src/verify.js"

const calls: Record<string, (input: { url: string; timeoutMs: number }) => Promise<unknown>> = {
  start: async () => webhooks({ encryptionKey: "a key that's long enough to start with" }).id,
  send: async ({ url, timeoutMs }) =>
    createWorkersSend()({ url, timeoutMs, headers: { "Webhook-Id": "1" }, body: '{"text":"é"}' }),
  verify: async ({ url }) => {
    const secret = createSecret()
    const body = '{"type":"invoice.paid"}'
    const timestamp = String(Math.floor(Date.now() / 1000))
    const headers = {
      "Webhook-Id": "1",
      "Webhook-Timestamp": timestamp,
      "Webhook-Signature": await sign([secret], { id: "1", timestamp, body })
    }
    const event = await verifyWebhook(new Request(url, { method: "POST", headers, body }), secret)
    return event.type
  },
  receive: async ({ url }) => {
    const secret = createSecret()
    const body = new TextEncoder().encode('{"type":"user.created","data":"é"}')
    const now = new Date()
    const timestamp = String(Math.floor(now.getTime() / 1000))
    const headers = new Headers({
      "svix-id": "msg_1",
      "svix-timestamp": timestamp,
      "svix-signature": await sign([secret], { id: "msg_1", timestamp, body })
    })
    return standardWebhooks({ secret, handle: () => undefined }).read({ url, headers, body, secrets: [secret], now })
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    const { call, ...input } = (await request.json()) as { call: string; url: string; timeoutMs: number }
    try {
      return Response.json({ result: await calls[call]!(input) })
    } catch (error) {
      return Response.json({ error: error instanceof SendError ? error.code : String(error) })
    }
  }
}
