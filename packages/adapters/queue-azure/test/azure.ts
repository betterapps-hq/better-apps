// A made-up Azure Service Bus with one queue. It checks who's asking the way Azure's documentation says.
import { createHmac } from "node:crypto"
import { createApiMock } from "@buildkitgg/api-mocker"
import { HttpResponse } from "msw"
import { setupServer } from "msw/node"

export const namespace = "acme-prod"
const host = `${namespace}.servicebus.windows.net`
export const queueName = "orders/paid"
export const policyName = "better-invoices"
export const key = "bm90IGEgcmVhbCBrZXk="
export const connectionString = `Endpoint=sb://${host}/;SharedAccessKeyName=${policyName};SharedAccessKey=${key};EntityPath=${queueName}`

type Message = { Body: string; BrokerProperties: { MessageId?: string } }

/** How Azure's documentation has a token checked: over the encoded address and when it ends, with the key as text. */
function isLetIn(header: string | null): boolean {
  const [scheme, token = ""] = (header ?? "").split(" ")
  const given = new URLSearchParams(token)
  const resource = encodeURIComponent(`https://${host}/${queueName}`)
  const expiry = Number(given.get("se"))
  return (
    scheme === "SharedAccessSignature" &&
    token.includes(`sr=${resource}&`) &&
    given.get("skn") === policyName &&
    given.get("sig") === createHmac("sha256", key).update(`${resource}\n${expiry}`).digest("base64") &&
    expiry > Date.now() / 1000
  )
}

const refuse = (code: number, detail: string) =>
  new HttpResponse(`<Error><Code>${code}</Code><Detail>${detail}</Detail></Error>`, { status: code })

export function createAzure() {
  const calls: Message[][] = []
  let next: Response | null = null
  const server = setupServer()
  const api = createApiMock(server)
  const listen = () =>
    api.post(`https://${host}/${queueName}/messages`, async ({ request }) => {
      if (!isLetIn(request.headers.get("authorization"))) {
        return refuse(401, "InvalidSignature: The token has an invalid signature.")
      }
      if (request.headers.get("content-type") !== "application/vnd.microsoft.servicebus.json") {
        return refuse(400, "The whole list would be one message.")
      }
      if (next) {
        return next.clone()
      }
      calls.push((await request.json()) as Message[])
      return new HttpResponse(null, { status: 201, headers: { "content-type": "application/xml; charset=utf-8" } })
    })
  return {
    server,
    /** The messages of each call that Azure took. */
    calls,
    /** Has Azure answer this from now on. */
    answer: (response: Response) => void (next = response),
    reset() {
      api.reset()
      listen()
      calls.length = 0
      next = null
    }
  }
}
