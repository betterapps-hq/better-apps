// A kind of queue that a test decides about. Its requests go to the test's receivers, at an address for each queue.
import { BetterAppsError } from "better-apps"
import type { QueueAdapter } from "../src/index.js"
import type { SentRequest } from "./receivers.js"

export type TestQueueInput = { type: "testQueue"; name: string; token: string }

const refuse = (message: string, field: string): never => {
  throw new BetterAppsError("INVALID_INPUT", message, { issues: [{ message, path: ["queue", field] }] })
}

/** A queue that takes 5 messages and 5,000 bytes in a call, once a second, and messages of 2,000 bytes. */
export const testQueue = <Setup extends Record<string, string | null>>(
  changes: Partial<QueueAdapter<TestQueueInput, { name: string }, Setup>> = {}
): QueueAdapter<TestQueueInput, { name: string }, Setup> => ({
  type: "testQueue",
  limits: { messageBytes: 2000, batchMessages: 5, batchBytes: 5000, callsPerSecond: 1 },
  parse: ({ name, token }) => {
    if (typeof name !== "string" || !/^[a-z]+$/.test(name)) {
      return refuse("Enter the queue's name.", "name")
    }
    return typeof token === "string" ? { settings: { name }, credentials: token } : refuse("Enter a token.", "token")
  },
  send: async (messages, { settings, credentials, fetch, signal }) => {
    const response = await fetch(queueUrl(settings.name), {
      method: "POST",
      headers: { authorization: `Bearer ${credentials}` },
      body: JSON.stringify({ messages: messages.map(({ body }) => JSON.parse(body) as unknown) }),
      signal
    })
    const retryAfter = response.headers.get("retry-after")
    const answer = {
      statusCode: response.status,
      body: await response.text(),
      retryAfter: retryAfter === null ? null : Number(retryAfter)
    }
    return messages.map(() => answer)
  },
  ...changes
})

export const queueUrl = (name: string) => `https://queues.example.com/${name}`

/** The events that a call put in a queue. */
export const messagesOf = ({ body }: Pick<SentRequest, "body">) =>
  (JSON.parse(body) as { messages: { id: string; type: string; isTest: boolean; data: unknown }[] }).messages
