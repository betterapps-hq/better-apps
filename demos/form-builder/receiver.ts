// Another app that gets copies of answers, to try them on your own computer. Start it with an app's secret, which you see
// once you've added http://localhost:4100 to a form: node receiver.ts whsec_…
//
// Type a status code, such as 500, to have it refuse everything with that, and 200 to have it take them again.
import { createServer } from "node:http"
import { createInterface } from "node:readline"
import { verifyWebhook } from "@better-apps/webhooks/verify"

const port = 4100
const taken = 200
const secrets = process.argv.slice(2)
const say = (text: string) => void process.stdout.write(`${text}\n`)
let answer = taken

const server = createServer(async (incoming, response) => {
  const parts: Uint8Array[] = []
  for await (const part of incoming) {
    parts.push(part as Uint8Array)
  }
  if (answer !== taken) {
    say(`Refused something with ${answer}`)
    response.writeHead(answer).end()
    return
  }
  const request = new Request(`http://localhost:${port}`, {
    method: "POST",
    headers: new Headers(incoming.headers as Record<string, string>),
    body: Buffer.concat(parts)
  })
  try {
    const { type, isTest, data } = await verifyWebhook(request, secrets)
    say(`${isTest ? `${type}, a test` : type}: ${JSON.stringify(data)}`)
    response.writeHead(taken).end()
  } catch (error) {
    say(String(error))
    response.writeHead(401).end("This isn't from Better Forms.")
  }
})

createInterface({ input: process.stdin }).on("line", (line) => {
  const code = Number(line)
  if (code >= taken && code < 600) {
    answer = code
    say(code === taken ? "Taking copies again" : `Refusing everything with ${code}`)
  }
})

server.listen(port, "localhost", () => say(`Waiting for copies at http://localhost:${port}`))
