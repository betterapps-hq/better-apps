const pattern = /^https:\/\/sqs\.([a-z]{2}(?:-[a-z]+)+-\d{1,2})\.amazonaws\.com\/(\d{12})\/([\w-]{1,80})(\.fifo)?$/

/** What a queue's URL says about it. */
export type Queue = { region: string; name: string; arn: string; isFifo: boolean }

/** Reads a queue's URL. It's null when it isn't one. */
export function readQueueUrl(url: string): Queue | null {
  const [, region, accountId, name, fifo] = pattern.exec(url) ?? []
  return region && accountId && name
    ? { region, name, arn: `arn:aws:sqs:${region}:${accountId}:${name}${fifo ?? ""}`, isFifo: fifo !== undefined }
    : null
}
