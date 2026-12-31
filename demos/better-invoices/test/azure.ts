// Azure Service Bus, for tests and stories, which reach nobody. It lets in every policy except one.
import type { SendResult } from "@better-apps/webhooks"

/** The name of a policy whose key somebody replaced. */
export const closedPolicy = "closed"

/** What Azure shows for a policy of a queue. */
export const connectionStringOf = (queueName: string) =>
  `Endpoint=sb://acme-prod.servicebus.windows.net/;SharedAccessKeyName=better-invoices;SharedAccessKey=bm90IGEga2V5;EntityPath=${queueName}`

/** What Azure answers to a request, or null for a request to somebody else. */
export function answerAzure({
  url,
  headers
}: {
  url: string
  headers: Readonly<Record<string, string>>
}): SendResult | null {
  if (!new URL(url).hostname.endsWith(".servicebus.windows.net")) {
    return null
  }
  return headers.authorization?.endsWith(`&skn=${closedPolicy}`)
    ? { statusCode: 401, body: "InvalidSignature: The token has an invalid signature.", retryAfter: null }
    : { statusCode: 201, body: "", retryAfter: null }
}
