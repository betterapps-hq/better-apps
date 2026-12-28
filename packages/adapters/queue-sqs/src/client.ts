// What a page needs to help someone make the role. It has nothing of the server in it, so it can run in a browser.
import { readQueueUrl } from "./queueUrl.js"

/** What a customer needs to know to let the app in. `listQueueTypes` has it for whoever asks. */
export type AmazonSqsSetup = {
  /** The app's own AWS account, which the role trusts. */
  accountId: string
  /** What the app says whenever it uses this customer's role. The role has to ask for it. */
  externalId: string
  /** Where the app keeps `role-template.json`, or null when it doesn't. */
  templateUrl: string | null
}

/** The role that a customer makes for one queue. */
export type AmazonRole = {
  /** What the role may do, as JSON to paste at Amazon. It can only send to this queue. */
  permissionPolicy: string
  /** Opens Amazon with the whole role filled in, or null when the app has no template for it. */
  createUrl: string | null
}

/**
 * The role that lets the app send to a queue. It's null until the queue's URL is right.
 *
 * @example
 *   const role = describeRole(queueUrl, queueType)
 */
export function describeRole(
  queueUrl: string,
  { accountId, externalId, templateUrl }: AmazonSqsSetup
): AmazonRole | null {
  const queue = readQueueUrl(queueUrl.trim())
  if (!queue || queue.isFifo) {
    return null
  }
  const { region, name, arn } = queue
  const statement = { Effect: "Allow", Action: "sqs:SendMessage", Resource: arn }
  const filledIn = new URLSearchParams({
    templateURL: templateUrl ?? "",
    // Amazon allows no underscore in it.
    stackName: `webhooks-${name.replaceAll("_", "-")}`,
    param_QueueArn: arn,
    param_AccountId: accountId,
    param_ExternalId: externalId
  })
  return {
    permissionPolicy: JSON.stringify({ Version: "2012-10-17", Statement: [statement] }, null, 2),
    createUrl:
      templateUrl &&
      `https://${region}.console.aws.amazon.com/cloudformation/home?region=${region}#/stacks/create/review?${filledIn}`
  }
}
