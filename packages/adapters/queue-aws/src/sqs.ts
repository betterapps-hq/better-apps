import { WebhooksError, type QueueAdapter, type SendResult } from "@better-apps/webhooks"
import type { AmazonSqsSetup } from "./client.js"
import { readQueueUrl, type Queue } from "./queueUrl.js"
import { createRoles, isThrottled, toExternalId, type Assumed } from "./roles.js"
import { callAmazon, type AmazonCredentials } from "./sign.js"

/** What a customer fills in for a queue of theirs. */
export type AmazonSqsInput = {
  type: "amazonSqs"
  /** Such as `https://sqs.eu-west-1.amazonaws.com/111122223333/orders`. It can't be a FIFO queue. */
  queueUrl: string
  /** The role in their AWS account that can send to the queue, such as `arn:aws:iam::111122223333:role/webhooks`. */
  roleArn: string
}

/** What a page can show of a queue. */
export type AmazonSqsSettings = { queueUrl: string; roleArn: string }

export type AmazonSqsOptions = {
  /** The app's own AWS account, which has 12 digits. Customers' roles trust it. */
  accountId: string
  /**
   * The app's access key in that account, or a function that gets one, such as the AWS SDK's `fromNodeProviderChain()`.
   * It needs only the permission `sts:AssumeRole`.
   */
  credentials: AmazonCredentials | (() => Promise<AmazonCredentials>)
  /**
   * Where you keep a copy of this package's `role-template.json`, such as
   * `https://acme-public.s3.eu-west-1.amazonaws.com/role-template.json`. Amazon only takes it from S3. With it, customers
   * can create the role with one link.
   */
  templateUrl?: string | undefined
}

function refuse(message: string, field: keyof AmazonSqsSettings): never {
  throw new WebhooksError("INVALID_INPUT", message, { issues: [{ message, path: ["queue", field] }] })
}

/** What somebody pasted, without the spaces around it. */
const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

function readUrl(value: unknown): string {
  const url = clean(value)
  const queue = readQueueUrl(url)
  if (!queue) {
    return refuse(
      "Copy the queue URL from Amazon, such as https://sqs.eu-west-1.amazonaws.com/111122223333/orders.",
      "queueUrl"
    )
  }
  return queue.isFifo
    ? refuse("Choose a standard queue. We can't keep events in order, which a FIFO queue is for.", "queueUrl")
    : url
}

/** The queue of a URL that was saved, so it was right then. */
function queueOf(url: string): Queue {
  const queue = readQueueUrl(url)
  if (!queue) {
    throw new Error("The URL of an Amazon SQS queue can't be read.")
  }
  return queue
}

function readRole(value: unknown): string {
  const arn = clean(value)
  return /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,576}$/.test(arn)
    ? arn
    : refuse("Copy the role ARN from Amazon, such as arn:aws:iam::111122223333:role/webhooks.", "roleArn")
}

/** Whether Amazon couldn't say anything about a role for now. */
const isLater = ({ refusal }: Assumed): boolean =>
  refusal !== undefined && (refusal.statusCode === 429 || refusal.statusCode >= 500)

/** What Amazon's code for a problem comes to, as a status that webhooks knows. */
function toStatus(code: string, statusCode: number): number {
  if (isThrottled(code)) {
    return 429
  }
  return code.includes("AccessDenied") ? 403 : statusCode
}

/** The code of a call that failed, such as `QueueDoesNotExist`. */
function readCode(text: string): string {
  try {
    return String((JSON.parse(text) as { __type?: unknown }).__type)
  } catch {
    // Something between here and Amazon answered.
    return ""
  }
}

type Failure = { Id: string; Code: string; SenderFault: boolean }
type Answer = { Successful?: { Id: string }[]; Failed?: Failure[] }

/** What each message of a call got, in their order. */
function readAnswer(text: string, count: number): SendResult[] {
  const { Successful = [], Failed = [] } = JSON.parse(text) as Answer
  const results = new Map<string, SendResult>([
    ...Successful.map((one) => [one.Id, { statusCode: 200, body: JSON.stringify(one), retryAfter: null }] as const),
    ...Failed.map((one) => {
      const statusCode = toStatus(one.Code, one.SenderFault ? 400 : 500)
      return [one.Id, { statusCode, body: JSON.stringify(one), retryAfter: null }] as const
    })
  ])
  return Array.from(
    { length: count },
    (_, index) => results.get(String(index)) ?? { statusCode: 502, body: "", retryAfter: null }
  )
}

/**
 * Lets an app's customers choose a queue of theirs at Amazon. Each makes a role in their own account that can only send to
 * that queue, so they give the app no key. The app itself doesn't have to run there, but needs an AWS account.
 *
 * @example
 *   amazonSqs({
 *     accountId: "444455556666",
 *     credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }
 *   })
 */
export function amazonSqs({
  accountId,
  credentials,
  templateUrl
}: AmazonSqsOptions): QueueAdapter<AmazonSqsInput, AmazonSqsSettings, AmazonSqsSetup> {
  if (!/^\d{12}$/.test(accountId)) {
    throw new Error("`amazonSqs` needs the app's AWS account ID as `accountId`. It has 12 digits.")
  }
  if (typeof credentials !== "function" && !(credentials.accessKeyId && credentials.secretAccessKey)) {
    throw new Error("`amazonSqs` needs an access key of the app's AWS account as `credentials`.")
  }
  const roles = createRoles(credentials)

  return {
    type: "amazonSqs",
    limits: {
      // Amazon takes 1 MiB for a message, and for all of a call together.
      messageBytes: 1_048_576,
      batchMessages: 10,
      batchBytes: 1_048_576,
      // A standard queue has no limit of its own. This keeps one busy customer from taking all of the app's time.
      callsPerSecond: 10
    },
    getSetup: ({ orgId }) => ({ accountId, externalId: toExternalId(orgId), templateUrl: templateUrl ?? null }),
    parse: (input) => ({
      settings: { queueUrl: readUrl(input.queueUrl), roleArn: readRole(input.roleArn) },
      credentials: null
    }),
    check: async ({ settings: { queueUrl, roleArn }, orgId, fetch, signal }) => {
      // Only the app itself can have a queue in its own account.
      if (orgId !== null && roleArn.startsWith(`arn:aws:iam::${accountId}:`)) {
        refuse("This role is in our AWS account. Create one in yours, and copy its ARN.", "roleArn")
      }
      const { own, other } = await roles.tryOut({ roleArn, queue: queueOf(queueUrl), orgId, fetch, signal })
      if (own.refusal && !isLater(own)) {
        refuse(
          "Amazon doesn't let us use this role. Check that it trusts our AWS account with your external ID. If you just created it, try again in a minute.",
          "roleArn"
        )
      }
      if (own.session && other.session) {
        refuse(
          "This role also works without the external ID, so others could use it too. Have the role's trust policy require exactly that ID, then try again.",
          "roleArn"
        )
      }
      if (isLater(own) || isLater(other)) {
        refuse("Amazon can't check this role right now. Try again in a minute.", "roleArn")
      }
    },
    send: async (messages, { settings: { queueUrl, roleArn }, orgId, fetch, signal }) => {
      const queue = queueOf(queueUrl)
      const { session, refusal } = await roles.open({ roleArn, queue, orgId, fetch, signal })
      if (refusal) {
        return messages.map(() => refusal)
      }
      const headers = { "content-type": "application/x-amz-json-1.0", "x-amz-target": "AmazonSQS.SendMessageBatch" }
      const body = JSON.stringify({
        QueueUrl: queueUrl,
        Entries: messages.map(({ body: MessageBody }, index) => ({ Id: String(index), MessageBody }))
      })
      const request = { service: "sqs", region: queue.region, headers, body } as const
      const { statusCode, text } = await callAmazon(session, request, { fetch, signal })
      if (statusCode === 200) {
        return readAnswer(text, messages.length)
      }
      const answer = { statusCode: toStatus(readCode(text), statusCode), body: text, retryAfter: null }
      if (answer.statusCode === 403) {
        // The customer may have changed the role, or ended what it gave.
        roles.forget({ roleArn, queue, orgId })
      }
      return messages.map(() => answer)
    }
  }
}
