import { testDatabase } from "@better-apps/testing/database"
import { testIdentity } from "@better-apps/testing/identity"
import { QueueSetupError, webhooks, type SendWebhook } from "@better-apps/webhooks"
import { BetterAppsError, createBetterApps, defineEvent } from "better-apps"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { accountId, appKey, createAmazon, failure, queueUrl, roleArn } from "../test/amazon.js"
import { amazonSqs, type AmazonCredentials, type AmazonSqsInput, type AmazonSqsOptions } from "./index.js"

const amazon = createAmazon()
beforeAll(() => amazon.server.listen({ onUnhandledFrame: "error" }))
beforeEach(() => amazon.reset())
afterEach(() => void vi.useRealTimers())
afterAll(() => amazon.server.close())

const input: AmazonSqsInput = { type: "amazonSqs", queueUrl, roleArn }
const settings = { queueUrl, roleArn }

const open = (options: Partial<AmazonSqsOptions> = {}) => amazonSqs({ accountId, credentials: appKey, ...options })

const target = (orgId: string | null = "acme") => ({
  settings,
  credentials: null,
  orgId,
  destinationId: "destination",
  fetch,
  signal: AbortSignal.timeout(5000)
})

/** Sends messages, and returns what each got. */
const send = async (adapter: ReturnType<typeof open>, bodies: readonly string[] = ["{}"], orgId = "acme") =>
  adapter.send(
    bodies.map((body, index) => ({ id: `event_${index}`, body })),
    target(orgId)
  )

describe("the app's own account", () => {
  it("has to be there", () => {
    expect(() => open({ accountId: "acme" })).toThrow("It has 12 digits.")
    expect(() => open({ credentials: { ...appKey, secretAccessKey: "" } })).toThrow("needs an access key")
  })

  it("is what a customer needs to know, with an external ID of their own", () => {
    const templateUrl = "https://acme-public.s3.eu-west-1.amazonaws.com/role-template.json"
    expect(open({ templateUrl }).getSetup!({ orgId: "acme" })).toEqual({
      accountId,
      externalId: "org:acme",
      templateUrl
    })
    expect(open().getSetup!({ orgId: null })).toEqual({ accountId, externalId: "app", templateUrl: null })
  })

  it("never has one external ID for two organizations, whatever their IDs are", () => {
    const orgIds = ["app", "a b", "a=20b", "a%20b", "a*b", "a'b", "a~b", "ærø", "a/b", "org:a", "a", "A"]
    const externalIds = orgIds.map((orgId) => open().getSetup!({ orgId }).externalId)
    expect(new Set([...externalIds, "app"]).size).toBe(orgIds.length + 1)
    // What Amazon takes.
    externalIds.forEach((externalId) => expect(externalId).toMatch(/^[\w+=,.@:/-]{2,1224}$/))
  })
})

describe("what a customer fills in", () => {
  it("is all shown, since there's no key in it", () => {
    expect(open().parse(input)).toEqual({ settings, credentials: null })
    const spaced = { ...input, queueUrl: ` ${queueUrl}\n`, roleArn: `${roleArn} ` }
    expect(open().parse(spaced)).toEqual(open().parse(input))
  })

  const copyUrl = "Copy the queue URL from Amazon, such as https://sqs.eu-west-1.amazonaws.com/111122223333/orders."
  const copyRole = "Copy the role ARN from Amazon, such as arn:aws:iam::111122223333:role/webhooks."
  it.each([
    ["queueUrl", undefined, copyUrl],
    ["queueUrl", "paid-invoices", copyUrl],
    ["queueUrl", "https://sqs.eu-west-1.amazonaws.com.example.com/111122223333/orders", copyUrl],
    ["queueUrl", "https://example.com#.amazonaws.com/111122223333/orders", copyUrl],
    [
      "queueUrl",
      `${queueUrl}.fifo`,
      "Choose a standard queue. We can't keep events in order, which a FIFO queue is for."
    ],
    ["roleArn", "webhooks", copyRole],
    ["roleArn", "arn:aws:iam::111122223333:user/alex", copyRole],
    ["roleArn", `${roleArn}\r\nmore`, copyRole]
  ])("needs a %s other than %j", (field, value, message) => {
    const parse = () => open().parse({ ...input, [field]: value } as AmazonSqsInput)
    expect(parse).toThrow(BetterAppsError)
    expect(parse).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT", message, issues: [{ message, path: ["queue", field] }] })
    )
  })
})

describe("a role, before it's saved", () => {
  const messageOf = async (orgId?: string | null) =>
    open().check!(target(orgId)).then(
      () => null,
      (error: unknown) => {
        if (!(error instanceof BetterAppsError)) {
          throw error
        }
        expect(error).toMatchObject({ code: "INVALID_INPUT", issues: [{ path: ["queue", "roleArn"] }] })
        return error.message
      }
    )

  it("is tried for this organization, and for one that doesn't exist", async () => {
    expect(await messageOf()).toBeNull()
    expect(amazon.asked).toHaveLength(2)
    expect(amazon.asked.map((given) => given.get("ExternalId")).sort()).toEqual([
      "org:acme",
      expect.stringMatching(/^org:acme[0-9a-f-]{36}$/)
    ])
  })

  it("can't be another organization's", async () => {
    expect(await messageOf("globex")).toMatch(/^Amazon doesn't let us use this role\./)
    expect(await messageOf(null)).toMatch(/^Amazon doesn't let us use this role\./)
  })

  it.each([
    ["anybody", "*"],
    ["every organization of the app", "org:*"],
    ["every organization whose ID starts the same", "org:acme*"]
  ])("can't be one that lets in %s", async (_, externalId) => {
    amazon.roles.set(roleArn, externalId)
    expect(await messageOf()).toMatch(/^This role also works without the external ID/)
  })

  it("can't be in the app's own account, unless the queue is the app's own too", async () => {
    const ours = `arn:aws:iam::${accountId}:role/of-the-app`
    amazon.roles.set(ours, "org:acme")
    const check = async (orgId: string | null) =>
      open().check!({ ...target(orgId), settings: { queueUrl, roleArn: ours } })
    await expect(check("acme")).rejects.toThrow("This role is in our AWS account. Create one in yours")
    expect(amazon.asked).toEqual([])
    amazon.roles.set(ours, "app")
    await expect(check(null)).resolves.toBeUndefined()
  })

  it.each([
    [400, "Throttling"],
    [503, "ServiceUnavailable"]
  ])("can't be checked when Amazon answers %i %s", async (statusCode, code) => {
    const later = "Amazon can't check this role right now. Try again in a minute."
    amazon.whenAsked(() => amazon.refusal(statusCode, code))
    expect(await messageOf()).toBe(later)
    // Not knowing whether others get in isn't good enough either.
    amazon.whenAsked((externalId) => (externalId === "org:acme" ? null : amazon.refusal(statusCode, code)))
    expect(await messageOf()).toBe(later)
  })

  it("isn't to blame when the app's own key doesn't work", async () => {
    const adapter = open({ credentials: { ...appKey, secretAccessKey: "another one" } })
    await expect(adapter.check!(target())).rejects.toThrow(QueueSetupError)
  })
})

describe("a call", () => {
  it("has each message as it is, in the queue's own region", async () => {
    const bodies = [`{"id":"1","data":{"text":"Ærø \\"1\\" 🧾"}}`, `{"id":"2"}`]
    const results = await send(open(), bodies)
    expect(amazon.calls).toEqual([{ region: "eu-west-1", queueUrl, bodies }])
    expect(results).toEqual([
      { statusCode: 200, body: '{"Id":"0","MessageId":"message 0"}', retryAfter: null },
      { statusCode: 200, body: '{"Id":"1","MessageId":"message 1"}', retryAfter: null }
    ])
    expect(Object.fromEntries(amazon.asked[0]!)).toMatchObject({
      Action: "AssumeRole",
      RoleArn: roleArn,
      DurationSeconds: "900",
      ExternalId: "org:acme"
    })
  })

  it("can go through for some messages only", async () => {
    const Failed = [
      { Id: "3", Code: "InternalError", SenderFault: false },
      { Id: "1", Code: "InvalidMessageContents", SenderFault: true },
      { Id: "2", Code: "RequestThrottled", SenderFault: true },
      { Id: "4", Code: "KmsAccessDenied", SenderFault: true }
    ]
    amazon.whenSent(() => ({ statusCode: 200, body: JSON.stringify({ Successful: [{ Id: "0" }], Failed }) }))
    const results = await send(open(), Array<string>(6).fill("{}"))
    expect(results.map(({ statusCode }) => statusCode)).toEqual([200, 400, 429, 500, 403, 502])
    expect(results[1]!.body).toContain("InvalidMessageContents")
  })

  it.each([
    [400, "com.amazonaws.sqs#QueueDoesNotExist", 400],
    [400, "com.amazonaws.sqs#RequestThrottled", 429],
    [403, "com.amazon.coral.service#ThrottlingException", 429],
    [403, "com.amazon.coral.service#AccessDeniedException", 403],
    [400, "com.amazonaws.sqs#KmsAccessDenied", 403],
    [500, "com.amazon.coral.service#InternalFailure", 500]
  ])("that fails with %i %s counts as a %i for each message", async (statusCode, type, status) => {
    amazon.whenSent(() => failure(statusCode, type))
    const results = await send(open(), ["{}", "{}"])
    expect(results).toHaveLength(2)
    results.forEach((result) => {
      expect(result).toEqual({ statusCode: status, body: failure(statusCode, type).body, retryAfter: null })
    })
  })

  it("can be answered by something that isn't Amazon", async () => {
    amazon.whenSent(() => ({ statusCode: 502, body: "<h1>Bad gateway</h1>" }))
    expect(await send(open())).toEqual([{ statusCode: 502, body: "<h1>Bad gateway</h1>", retryAfter: null }])
  })
})

describe("what a role gives", () => {
  it("is only for sending to that queue, whatever the role can do", async () => {
    const adapter = open()
    await send(adapter)
    const other = { queueUrl: "https://sqs.eu-north-1.amazonaws.com/111122223333/refunds", roleArn }
    await adapter.send([{ id: "event", body: "{}" }], { ...target(), settings: other })
    const policies = amazon.asked.map((given) => JSON.parse(given.get("Policy")!) as unknown)
    const only = (region: string, name: string) => ({
      Version: "2012-10-17",
      Statement: [
        { Effect: "Allow", Action: "sqs:SendMessage", Resource: `arn:aws:sqs:${region}:111122223333:${name}` },
        {
          Effect: "Allow",
          Action: ["kms:GenerateDataKey", "kms:Decrypt"],
          Resource: "*",
          Condition: { StringEquals: { "kms:ViaService": `sqs.${region}.amazonaws.com` } }
        }
      ]
    })
    expect(policies).toEqual([only("eu-west-1", "paid-invoices"), only("eu-north-1", "refunds")])
  })

  it("is used until it ends, by the organization it's for", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    amazon.roles.set("arn:aws:iam::111122223333:role/of-globex", "org:globex")
    const adapter = open()
    await send(adapter)
    await send(adapter)
    expect(amazon.asked).toHaveLength(1)
    // Another organization that names the same role doesn't get what this one has.
    expect(await send(adapter, ["{}"], "globex")).toMatchObject([{ statusCode: 403 }])
    vi.setSystemTime(Date.now() + 13 * 60_000)
    await send(adapter)
    expect(amazon.asked).toHaveLength(2)
    vi.setSystemTime(Date.now() + 60_000)
    await send(adapter)
    expect(amazon.asked).toHaveLength(3)
    expect(amazon.calls).toHaveLength(4)
  })

  it("is asked for again once Amazon refuses it", async () => {
    const adapter = open()
    await send(adapter)
    amazon.endSessions()
    expect(await send(adapter)).toMatchObject([{ statusCode: 403 }])
    expect(await send(adapter)).toMatchObject([{ statusCode: 200 }])
  })

  it("has to be complete", async () => {
    amazon.whenAsked(() => ({ statusCode: 200, body: "<AssumeRoleResponse/>" }))
    await expect(send(open())).rejects.toThrow("Amazon gave no credentials for a role.")
  })

  it.each([
    [403, "AccessDenied", 403],
    [400, "ValidationError", 400],
    [400, "Throttling", 429],
    [503, "ServiceUnavailable", 503]
  ])("is a try for each message when Amazon answers %i %s", async (statusCode, code, status) => {
    amazon.whenAsked(() => amazon.refusal(statusCode, code))
    const results = await send(open(), ["{}", "{}"])
    // It never says what Amazon says about the app's own user.
    const body = `Using the role failed with ${code}.`
    expect(results).toEqual(Array(2).fill({ statusCode: status, body, retryAfter: null }))
  })
})

describe("the app's own key", () => {
  it("can come from a function, such as the AWS SDK's", async () => {
    const credentials = vi.fn<() => Promise<AmazonCredentials & { expiration: Date }>>(async () => ({
      ...appKey,
      expiration: new Date()
    }))
    expect(await send(open({ credentials }))).toMatchObject([{ statusCode: 200 }])
    expect(credentials).toHaveBeenCalledTimes(1)
  })

  it("is the app's own problem when it doesn't work", async () => {
    const wrong = open({ credentials: { ...appKey, secretAccessKey: "another one" } })
    await expect(send(wrong)).rejects.toThrow(
      new QueueSetupError("Amazon doesn't accept the app's own AWS credentials (InvalidClientTokenId).")
    )
    const cause = new Error("There's no profile.")
    const none = open({ credentials: async () => Promise.reject(cause) })
    await expect(send(none)).rejects.toThrow(expect.objectContaining({ name: "QueueSetupError", cause }))
  })
})

describe("in an app", () => {
  /** The app's own way to make requests, which the mock can answer. */
  const sendWebhook: SendWebhook = async ({ url, headers, body, maxAnswerBytes }) => {
    const response = await fetch(url, { method: "POST", headers, body })
    return { statusCode: response.status, body: (await response.text()).slice(0, maxAnswerBytes), retryAfter: null }
  }

  function start() {
    const identity = testIdentity([
      { id: "alex", name: "Alex", orgId: "acme", roles: ["owner"] },
      { id: "gus", name: "Gus", orgId: "globex", roles: ["owner"] }
    ])
    const app = createBetterApps({
      database: testDatabase(),
      identity,
      events: { "invoice.paid": defineEvent<{ invoice: { id: string } }>({ getOrgId: () => "acme" }) },
      features: [
        webhooks({
          encryptionKey: "a key for tests only, which is long enough",
          queues: [amazonSqs({ accountId, credentials: appKey })],
          send: sendWebhook
        })
      ]
    })
    return { app, as: (userId: "alex" | "gus") => ({ actor: identity.actor(userId) }) }
  }

  it("puts events in the customer's queue", async () => {
    const { app, as } = start()
    const { queueTypes } = await app.api.webhooks.listQueueTypes(undefined, as("alex"))
    expectTypeOf(queueTypes[0]!).toEqualTypeOf<{
      type: "amazonSqs"
      accountId: string
      externalId: string
      templateUrl: string | null
    }>()
    expect(queueTypes).toEqual([{ type: "amazonSqs", accountId, externalId: "org:acme", templateUrl: null }])

    const { destination } = await app.api.webhooks.create({ queue: input, events: ["*"] }, as("alex"))
    expectTypeOf(destination.queue).toEqualTypeOf<{ type: "amazonSqs"; queueUrl: string; roleArn: string } | null>()
    expect(destination.queue).toEqual(input)

    await app.emit("invoice.paid", { invoice: { id: "one" } })
    await app.emit("invoice.paid", { invoice: { id: "two" } })
    await app.deliverEvents()
    expect(amazon.calls.flatMap(({ bodies }) => bodies).map((body) => JSON.parse(body) as unknown)).toMatchObject([
      { type: "invoice.paid", orgId: "acme", data: { invoice: { id: expect.any(String) } } },
      { type: "invoice.paid", isTest: false }
    ])
    const { deliveries } = await app.api.webhooks.listDeliveries({ destinationId: destination.id }, as("alex"))
    expect(deliveries.map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("doesn't let one customer use another's role", async () => {
    const { app, as } = start()
    await expect(app.api.webhooks.create({ queue: input, events: ["*"] }, as("gus"))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ path: ["queue", "roleArn"] }]
    })
    expect((await app.api.webhooks.list(undefined, as("gus"))).destinations).toEqual([])
  })
})
