import { WebhooksError, type QueueAdapter, type SendResult } from "@better-apps/webhooks"
import { readConnectionString, type ConnectionString } from "./connectionString.js"
import { signToken } from "./sign.js"

/** What a customer fills in for a queue of theirs. */
export type AzureServiceBusInput = {
  type: "azureServiceBus"
  /**
   * The connection string of a policy that they made on the queue itself, with only **Send**. One of the whole namespace
   * is refused, since it opens every queue in it.
   */
  connectionString: string
}

/** What a page can show of a queue: the namespace that it's in, its name, and which policy lets the app in. */
export type AzureServiceBusSettings = { namespace: string; queueName: string; policyName: string }

function refuse(message: string): never {
  throw new WebhooksError("INVALID_INPUT", message, { issues: [{ message, path: ["queue", "connectionString"] }] })
}

/** Reads what somebody pasted, which has to be about one queue. */
function readInput(value: unknown): ConnectionString & { queueName: string } {
  const connection = typeof value === "string" ? readConnectionString(value) : null
  if (!connection) {
    return refuse("Copy the whole primary connection string from Azure. It starts with Endpoint=sb://.")
  }
  const { queueName } = connection
  return queueName === undefined
    ? refuse("This connection string opens every queue in your namespace. Use one from a policy on the queue itself.")
    : { ...connection, queueName }
}

/** What Azure answered. When it has too many requests, it can say so with another status, and how long to wait in words. */
function toResult(statusCode: number, body: string, retryAfter: string | null): SendResult {
  if (statusCode !== 429 && !/being throttled/i.test(body)) {
    return { statusCode, body, retryAfter: retryAfter === null ? null : Number(retryAfter) }
  }
  const seconds = retryAfter ?? /wait (\d+) seconds/i.exec(body)?.[1]
  return { statusCode: 429, body, retryAfter: seconds === undefined ? null : Number(seconds) }
}

/** The longest ID that Azure takes for a message. */
const longestId = 128

/**
 * Lets an app's customers choose a queue of theirs at Azure Service Bus. The app itself doesn't have to run there, and
 * needs no Azure account.
 *
 * @example
 *   webhooks({ encryptionKey: env.WEBHOOKS_KEY, queues: [azureServiceBus()] })
 */
export const azureServiceBus = (): QueueAdapter<AzureServiceBusInput, AzureServiceBusSettings> => ({
  type: "azureServiceBus",
  limits: {
    // Azure takes 256 KB for a message, and for all of a call together. That's with what it adds to each, and every quote
    // in an event is one byte more on the way. More is only for its Premium tier, and a connection string doesn't say
    // which one it is.
    messageBytes: 200_000,
    batchMessages: 50,
    batchBytes: 200_000,
    // A Standard namespace has 1,000 credits a second for everything in it, and a small message takes one. This uses a
    // quarter of them.
    callsPerSecond: 5
  },
  parse: ({ connectionString }) => {
    const { namespace, queueName, keyName, key } = readInput(connectionString)
    return { settings: { namespace, queueName, policyName: keyName }, credentials: key }
  },
  send: async (messages, { settings: { namespace, queueName, policyName }, credentials, fetch, signal }) => {
    if (credentials === null) {
      throw new Error("A queue at Azure Service Bus has no key.")
    }
    const url = `https://${namespace}.servicebus.windows.net/${queueName}`
    const response = await fetch(`${url}/messages`, {
      method: "POST",
      headers: {
        authorization: await signToken(url, { keyName: policyName, key: credentials }),
        // Exactly this, without a charset. With one, a Standard namespace takes the whole list as one message.
        "content-type": "application/vnd.microsoft.servicebus.json"
      },
      body: JSON.stringify(
        messages.map(({ id, body }) => ({
          Body: body,
          // With this, a queue that drops repeats knows one.
          BrokerProperties: id.length > longestId ? {} : { MessageId: id }
        }))
      ),
      signal
    })
    const result = toResult(response.status, await response.text(), response.headers.get("retry-after"))
    // Azure takes all of a call or none of it.
    return messages.map(() => result)
  }
})
