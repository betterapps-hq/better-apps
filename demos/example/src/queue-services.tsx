// The services where a webhook's queue can be: what each is called, and what a page shows of a queue there.
import type { ShownDestination } from "@better-apps/webhooks/client"
import type { ReactNode } from "react"
import { AmazonLogo } from "./amazon-logo"
import type { App } from "./app-types"
import { CloudflareLogo } from "./cloudflare-logo"

type Queue = NonNullable<ShownDestination<App>["queue"]>
export type QueueType = Queue["type"]

interface QueueService {
  name: string
  company: string
  logo: ReactNode
  /** What someone reads when it stopped letting us in, and the way to change that. */
  refusal: { title: string; action: string }
}

export const queueServices: Record<QueueType, QueueService> = {
  amazonSqs: {
    name: "Amazon SQS",
    company: "Amazon",
    logo: <AmazonLogo />,
    refusal: { title: "Amazon doesn’t let us send to this queue", action: "Check the role" }
  },
  cloudflareQueues: {
    name: "Cloudflare Queues",
    company: "Cloudflare",
    logo: <CloudflareLogo />,
    refusal: { title: "Cloudflare no longer accepts the API token", action: "Enter a new one" }
  }
}

interface QueueDescription {
  /** Which one it is, in a few words. */
  place: string
  /** What was filled in, except a token. */
  facts: { label: string; value: string }[]
}

export function describeQueue(queue: Queue): QueueDescription {
  const { name } = queueServices[queue.type]
  switch (queue.type) {
    case "amazonSqs":
      return {
        place: `${name}, queue ${queue.queueUrl.slice(queue.queueUrl.lastIndexOf("/") + 1)}`,
        facts: [
          { label: "Queue URL", value: queue.queueUrl },
          { label: "Role ARN", value: queue.roleArn }
        ]
      }
    case "cloudflareQueues":
      return {
        place: `${name}, queue ID ends in ${queue.queueId.slice(-4)}`,
        facts: [
          { label: "Account ID", value: queue.accountId },
          { label: "Queue ID", value: queue.queueId }
        ]
      }
  }
}

const either = new Intl.ListFormat("en-US", { type: "disjunction" })

/** The companies where a queue can be, such as "Amazon or Cloudflare". */
export const nameCompanies = (queueTypes: readonly { type: QueueType }[]): string =>
  either.format(queueTypes.map(({ type }) => queueServices[type].company))
