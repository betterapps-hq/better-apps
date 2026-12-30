// Uses customers' roles: the app says who it is and for whom, and gets credentials that end by themselves.
import { QueueSetupError, type QueueTarget, type SendResult } from "@better-apps/webhooks"
import type { Queue } from "./queueUrl.js"
import { callAmazon, type AmazonCredentials } from "./sign.js"

/** The shortest that Amazon gives. A new one is asked for a minute before it ends. */
const sessionSeconds = 900
const usedForMs = (sessionSeconds - 60) * 1000

/** How to use a role: for whom, for which queue, and with what to make requests. */
type Use = Pick<QueueTarget, "orgId" | "fetch" | "signal"> & { roleArn: string; queue: Pick<Queue, "arn" | "region"> }

/**
 * What the app may do with a role, whatever else its customer lets it do: send to that queue. A queue with a key of the
 * customer's own needs the key too, which only works by way of Amazon SQS there.
 */
const toPolicy = ({ arn, region }: Use["queue"]): string =>
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: "sqs:SendMessage", Resource: arn },
      {
        Effect: "Allow",
        Action: ["kms:GenerateDataKey", "kms:Decrypt"],
        Resource: "*",
        Condition: { StringEquals: { "kms:ViaService": `sqs.${region}.amazonaws.com` } }
      }
    ]
  })

/** Credentials of a role, or what Amazon said instead. */
export type Assumed = { session: AmazonCredentials; refusal?: never } | { refusal: SendResult; session?: never }

/** Whether Amazon had too many requests, which it says in several ways. */
export const isThrottled = (code: string): boolean => /throttl|RequestLimitExceeded/i.test(code)

/**
 * What the app says when it uses the role of an organization. Two organizations never have the same, since what Amazon
 * doesn't take is written as `=` and its code.
 */
export const toExternalId = (orgId: string | null): string =>
  orgId === null
    ? "app"
    : `org:${encodeURIComponent(orgId)
        .replace(/[!'()*~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
        .replaceAll("%", "=")}`

const readTag = (xml: string, name: string): string =>
  new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1] ?? ""

export function createRoles(credentials: AmazonCredentials | (() => Promise<AmazonCredentials>)) {
  // All of them last equally long, so the first ones in here end first.
  const sessions = new Map<string, { session: AmazonCredentials; endsAt: number }>()
  const keyOf = ({ orgId, roleArn, queue }: Pick<Use, "orgId" | "roleArn" | "queue">) =>
    `${toExternalId(orgId)} ${roleArn} ${queue.arn}`

  async function readCredentials(): Promise<AmazonCredentials> {
    try {
      return typeof credentials === "function" ? await credentials() : credentials
    } catch (error) {
      throw new QueueSetupError("The app has no AWS credentials, so it can't send to Amazon SQS.", { cause: error })
    }
  }

  /** Asks Amazon for credentials of a role, with an external ID. */
  async function assume(externalId: string, { roleArn, queue, fetch, signal }: Omit<Use, "orgId">): Promise<Assumed> {
    const body = new URLSearchParams({
      Action: "AssumeRole",
      Version: "2011-06-15",
      RoleArn: roleArn,
      RoleSessionName: "webhooks",
      DurationSeconds: String(sessionSeconds),
      ExternalId: externalId,
      Policy: toPolicy(queue)
    }).toString()
    const headers = { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }
    // It's the region that no account can turn off, and what it gives works in all of them.
    const request = { service: "sts", region: "us-east-1", headers, body } as const
    const { statusCode, text } = await callAmazon(await readCredentials(), request, { fetch, signal })
    if (statusCode === 200) {
      const [accessKeyId, secretAccessKey, sessionToken] = ["AccessKeyId", "SecretAccessKey", "SessionToken"].map(
        (name) => readTag(text, name)
      )
      if (!accessKeyId || !secretAccessKey || !sessionToken) {
        throw new Error("Amazon gave no credentials for a role.")
      }
      return { session: { accessKeyId, secretAccessKey, sessionToken } }
    }
    const code = readTag(text, "Code") || `status ${statusCode}`
    // Amazon's own sentence names the app's user there, so customers only get the code.
    const refuse = (status: number) => ({
      refusal: { statusCode: status, body: `Using the role failed with ${code}.`, retryAfter: null }
    })
    if (isThrottled(code)) {
      return refuse(429)
    }
    if (code === "AccessDenied" || code === "ValidationError" || statusCode >= 500) {
      return refuse(statusCode)
    }
    // The rest is about who asks, such as a key that was deleted.
    throw new QueueSetupError(`Amazon doesn't accept the app's own AWS credentials (${code}).`)
  }

  function keep(key: string, session: AmazonCredentials) {
    for (const [earlier, { endsAt }] of sessions) {
      if (endsAt > Date.now()) {
        break
      }
      sessions.delete(earlier)
    }
    sessions.delete(key)
    sessions.set(key, { session, endsAt: Date.now() + usedForMs })
  }

  return {
    /** Credentials of a role, which are kept until they end. */
    async open(use: Use): Promise<Assumed> {
      const key = keyOf(use)
      const kept = sessions.get(key)
      if (kept && kept.endsAt > Date.now()) {
        return { session: kept.session }
      }
      const assumed = await assume(toExternalId(use.orgId), use)
      if (assumed.session) {
        keep(key, assumed.session)
      }
      return assumed
    },
    /** Asks for new ones next time, as when Amazon no longer takes those that were kept. */
    forget: (use: Pick<Use, "orgId" | "roleArn" | "queue">) => void sessions.delete(keyOf(use)),
    /**
     * Tries a role now, as this organization and as one that doesn't exist. The other's ID starts the same, so a policy
     * with `org:*` or `org:acme*` lets it in, as it would an organization that does exist.
     */
    tryOut: async (use: Use): Promise<{ own: Assumed; other: Assumed }> => {
      const [own, other] = await Promise.all([
        assume(toExternalId(use.orgId), use),
        assume(toExternalId(`${use.orgId ?? ""}${crypto.randomUUID()}`), use)
      ])
      return { own, other }
    }
  }
}
