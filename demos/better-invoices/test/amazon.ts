// Amazon, for tests and stories, which reach nobody. Its roles let in whoever has an organization's external ID.
import type { SendResult } from "@better-apps/webhooks"

/** A role that also lets in everybody else. */
export const openRole = "arn:aws:iam::111122223333:role/open"
/** A role that lets nobody in anymore. */
export const closedRole = "arn:aws:iam::111122223333:role/closed"

const session = `<AssumeRoleResponse><AssumeRoleResult><Credentials>
  <AccessKeyId>ASIAIOSFODNN7EXAMPLE</AccessKeyId>
  <SecretAccessKey>the key of a session</SecretAccessKey>
  <SessionToken>the token of a session</SessionToken>
</Credentials></AssumeRoleResult></AssumeRoleResponse>`

const refusal = "<ErrorResponse><Error><Code>AccessDenied</Code></Error></ErrorResponse>"

function assumeRole(body: string): { statusCode: number; body: string } {
  const asked = new URLSearchParams(body)
  const role = asked.get("RoleArn")
  // The organization that the app makes up to try a role has an ID that ends in a UUID.
  const isMadeUp = /[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(asked.get("ExternalId") ?? "")
  const isLetIn = role === openRole || (role !== closedRole && !isMadeUp)
  return isLetIn ? { statusCode: 200, body: session } : { statusCode: 403, body: refusal }
}

function takeMessages(body: string): { statusCode: number; body: string } {
  const { Entries } = JSON.parse(body) as { Entries: { Id: string }[] }
  return { statusCode: 200, body: JSON.stringify({ Successful: Entries.map(({ Id }) => ({ Id, MessageId: Id })) }) }
}

/** What Amazon answers to a request, or null for a request to somebody else. */
export function answerAmazon({ url, body }: { url: string; body: string }): SendResult | null {
  const { hostname } = new URL(url)
  if (!hostname.endsWith(".amazonaws.com")) {
    return null
  }
  return { ...(hostname.startsWith("sts.") ? assumeRole(body) : takeMessages(body)), retryAfter: null }
}
