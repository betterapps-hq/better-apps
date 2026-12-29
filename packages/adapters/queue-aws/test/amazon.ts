// Amazon as far as this package uses it: roles that give credentials, and queues that take messages. It checks every
// signature with Node's own crypto, so nothing here shares code with what signs.
import { createHash, createHmac } from "node:crypto"
import { createApiMock } from "@buildkitgg/api-mocker"
import { HttpResponse, type HttpResponseResolver } from "msw"
import { setupServer } from "msw/node"

export const accountId = "444455556666"
export const appKey = { accessKeyId: "AKIDOFTHEAPP", secretAccessKey: "the secret of the app" }
export const queueUrl = "https://sqs.eu-west-1.amazonaws.com/111122223333/paid-invoices"
export const roleArn = "arn:aws:iam::111122223333:role/webhooks/SendToQueue"

type Entry = { Id: string; MessageBody: string }
type Answer = { statusCode: number; body: string }

const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest()
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

/** The access key ID of a request, once its signature is right for that key's secret. */
function readSigner(request: Request, body: string, secrets: ReadonlyMap<string, string>): string | null {
  const authorization = request.headers.get("authorization") ?? ""
  const pattern = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(.+?), SignedHeaders=(.+?), Signature=([0-9a-f]{64})$/
  const [, keyId = "", scope = "", names = "", signature] = pattern.exec(authorization) ?? []
  const secret = secrets.get(keyId)
  const { host, pathname } = new URL(request.url)
  const read = (name: string) => (name === "host" ? host : request.headers.get(name))
  const mustSign = [...request.headers.keys()].filter((name) => name.startsWith("x-amz-") || name === "content-type")
  const isWhole = ["host", ...mustSign].every((name) => names.split(";").includes(name))
  const lines = names.split(";").map((name) => `${name}:${read(name)}\n`)
  const canonical = [request.method, pathname, "", lines.join(""), names, sha256(body)].join("\n")
  const time = request.headers.get("x-amz-date") ?? ""
  const key = scope.split("/").reduce<string | Buffer>((from, part) => hmac(from, part), `AWS4${secret}`)
  const expected = hmac(key, ["AWS4-HMAC-SHA256", time, scope, sha256(canonical)].join("\n")).toString("hex")
  return secret && isWhole && expected === signature ? keyId : null
}

const refusal = (statusCode: number, code: string): Answer => ({
  statusCode,
  body: `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <Error>
    <Type>Sender</Type>
    <Code>${code}</Code>
    <Message>User: arn:aws:iam::${accountId}:user/of-the-app is not authorized.</Message>
  </Error>
</ErrorResponse>`
})

export const failure = (statusCode: number, type: string): Answer => ({
  statusCode,
  body: JSON.stringify({ __type: type, message: "Amazon says why." })
})

export function createAmazon() {
  const server = setupServer()
  const api = createApiMock(server)
  /** The external ID that each role asks for. A `*` at its end stands for anything, as with `StringLike` in a policy. */
  const roles = new Map<string, string>()
  const secrets = new Map<string, string>([[appKey.accessKeyId, appKey.secretAccessKey]])
  const tokens = new Map<string, string>()
  const asked: URLSearchParams[] = []
  const calls: { region: string; queueUrl: string; bodies: string[] }[] = []
  let answerRole: ((externalId: string) => Answer | null) | null = null
  let answerQueue: ((entries: readonly Entry[]) => Answer | null) | null = null

  function giveSession(): Answer {
    const count = tokens.size + 1
    const keyId = `ASIASESSION${count}`
    // The sort of characters that a real one has.
    const token = `session/${count}+of==`
    secrets.set(keyId, `the secret of session ${count}`)
    tokens.set(keyId, token)
    return {
      statusCode: 200,
      body: `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleResult>
    <Credentials>
      <AccessKeyId>${keyId}</AccessKeyId>
      <SecretAccessKey>${secrets.get(keyId)}</SecretAccessKey>
      <SessionToken>
        ${token}
      </SessionToken>
      <Expiration>2027-01-04T08:15:00Z</Expiration>
    </Credentials>
  </AssumeRoleResult>
</AssumeRoleResponse>`
    }
  }

  function assumeRole(signer: string | null, body: string): Answer {
    if (signer !== appKey.accessKeyId) {
      return refusal(403, "InvalidClientTokenId")
    }
    const given = new URLSearchParams(body)
    asked.push(given)
    const externalId = given.get("ExternalId") ?? ""
    const wanted = roles.get(given.get("RoleArn") ?? "")
    const isLetIn = wanted?.endsWith("*") ? externalId.startsWith(wanted.slice(0, -1)) : wanted === externalId
    return answerRole?.(externalId) ?? (isLetIn ? giveSession() : refusal(403, "AccessDenied"))
  }

  function sendMessages(signer: string | null, request: Request, body: string): Answer {
    if (!signer || tokens.get(signer) !== request.headers.get("x-amz-security-token")) {
      return failure(403, "com.amazon.coral.service#UnrecognizedClientException")
    }
    const given = JSON.parse(body) as { QueueUrl: string; Entries: Entry[] }
    const answer = answerQueue?.(given.Entries)
    if (answer) {
      return answer
    }
    const region = new URL(request.url).host.split(".")[1]!
    calls.push({ region, queueUrl: given.QueueUrl, bodies: given.Entries.map(({ MessageBody }) => MessageBody) })
    const Successful = given.Entries.map(({ Id }) => ({ Id, MessageId: `message ${Id}` }))
    return { statusCode: 200, body: JSON.stringify({ Successful, Failed: [] }) }
  }

  const listen = () => {
    const answer =
      (respond: (signer: string | null, request: Request, body: string) => Answer): HttpResponseResolver =>
      async ({ request }) => {
        const body = await request.text()
        const { statusCode, body: text } = respond(readSigner(request, body, secrets), request, body)
        return new HttpResponse(text, { status: statusCode })
      }
    api.post(
      "https://sts.us-east-1.amazonaws.com/",
      answer((signer, _, body) => assumeRole(signer, body))
    )
    api.post("https://sqs.:region.amazonaws.com/", answer(sendMessages))
  }

  return {
    server,
    /** What was asked of roles, and what queues got. */
    asked,
    calls,
    roles,
    /** Has roles answer something of their own. It returns null for what they usually do. */
    whenAsked: (answer: typeof answerRole) => void (answerRole = answer),
    /** Has queues answer something of their own. */
    whenSent: (answer: typeof answerQueue) => void (answerQueue = answer),
    refusal,
    /** Ends everything that roles gave. */
    endSessions: () => tokens.clear(),
    /** Starts afresh, with one role that lets in the organization `acme`. */
    reset() {
      api.reset()
      listen()
      answerRole = null
      answerQueue = null
      asked.length = 0
      calls.length = 0
      tokens.clear()
      roles.clear()
      roles.set(roleArn, "org:acme")
    }
  }
}
