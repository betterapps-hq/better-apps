// Another system that gets webhooks, to try them on your own computer. Start it with the secret of a webhook, which
// you see once you've added http://localhost:4100 in the app: node receiver.ts whsec_…
import { createServer } from "node:http"
import { verifyWebhook } from "@better-apps/webhooks/verify"

const port = 4100
const secrets = process.argv.slice(2)
const say = (text: string) => void process.stdout.write(`${text}\n`)

const server = createServer(async (incoming, response) => {
  const parts: Uint8Array[] = []
  for await (const part of incoming) {
    parts.push(part as Uint8Array)
  }
  const request = new Request(`http://localhost:${port}`, {
    method: "POST",
    headers: new Headers(incoming.headers as Record<string, string>),
    body: Buffer.concat(parts)
  })
  try {
    const { type, isTest, data } = await verifyWebhook(request, secrets)
    say(`${isTest ? `${type}, a test` : type}: ${JSON.stringify(data)}`)
    response.writeHead(204).end()
  } catch (error) {
    say(String(error))
    response.writeHead(400).end("This isn't a webhook I trust.")
  }
})

server.listen(port, "localhost", () => say(`Waiting for webhooks at http://localhost:${port}`))
