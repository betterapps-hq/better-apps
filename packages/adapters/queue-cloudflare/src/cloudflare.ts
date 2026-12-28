import { WebhooksError, type QueueAdapter } from "@better-apps/webhooks"

/** What a customer fills in for a queue of theirs. */
export type CloudflareQueueInput = {
  type: "cloudflareQueues"
  /** The ID of their Cloudflare account, which has 32 characters. */
  accountId: string
  /** The ID of the queue, which has 32 characters too. It isn't the queue's name. */
  queueId: string
  /**
   * A token with the permission **Queues Edit**. It can read, change and delete every queue in their account, since
   * Cloudflare has none for one queue. Tell them so before they paste it.
   */
  apiToken: string
}

/** What a page can show of a queue. */
export type CloudflareQueueSettings = { accountId: string; queueId: string }

const id = /^[0-9a-f]{32}$/
const apiToken = /^[\w.-]{20,300}$/

/** Takes what somebody pasted, without the spaces around it. */
function read(value: unknown, field: keyof CloudflareQueueInput, pattern: RegExp, message: string): string {
  const text = typeof value === "string" ? value.trim() : ""
  if (!pattern.test(text)) {
    throw new WebhooksError("INVALID_INPUT", message, { issues: [{ message, path: ["queue", field] }] })
  }
  return text
}

/**
 * Lets an app's customers choose a queue of theirs at Cloudflare. The app itself doesn't have to run there.
 *
 * @example
 *   webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: [cloudflareQueues()] })
 */
export const cloudflareQueues = (): QueueAdapter<CloudflareQueueInput, CloudflareQueueSettings> => ({
  type: "cloudflareQueues",
  limits: {
    // Cloudflare takes 128 KB for a message and 256 KB for a call, where 1 KB is 1,000 bytes, and counts up to 100 bytes
    // of its own for each message.
    messageBytes: 127_900,
    batchMessages: 100,
    batchBytes: 246_000,
    // A customer can make 1,200 calls in 5 minutes, for everything they do at Cloudflare. This uses a quarter of them.
    callsPerSecond: 1
  },
  parse: (input) => ({
    settings: {
      accountId: read(input.accountId, "accountId", id, "Copy the account ID from Cloudflare. It has 32 characters."),
      queueId: read(input.queueId, "queueId", id, "Copy the queue ID from Cloudflare, not the queue's name.")
    },
    credentials: read(input.apiToken, "apiToken", apiToken, "Copy the whole API token from Cloudflare.")
  }),
  send: async (messages, { settings: { accountId, queueId }, credentials, fetch, signal }) => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/queues/${queueId}/messages/batch`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${credentials}`, "content-type": "application/json" },
        // Each body is JSON already.
        body: `{"messages":[${messages.map(({ body }) => `{"body":${body},"content_type":"json"}`).join(",")}]}`,
        signal
      }
    )
    const retryAfter = response.headers.get("retry-after")
    const answer = {
      statusCode: response.status,
      body: await response.text(),
      retryAfter: retryAfter === null ? null : Number(retryAfter)
    }
    // Cloudflare takes all of a call or none of it.
    return messages.map(() => answer)
  }
})
