import { setInvoiceStatus } from "../src/invoices.functions"
import { app } from "../test/firstStart"
// What people did before a story starts, on top of the app's own sample data.
import { now } from "../test/now"
import { payment } from "../test/stripe"
import { as, browserOf, call } from "../test/visitor"
import { setClock } from "./clock"
import { closedAccountId } from "./standIns/webhookRequest"

const minutesAgo = (minutes: number) => new Date(Number(now) - minutes * 60_000)

/** Adds files to an invoice as Alan, in this order. */
export async function addFiles(invoiceId: string, ...files: File[]): Promise<void> {
  for (const file of files) {
    const { name, type: contentType, size } = file
    const { body } = await call("alan", "POST /attachments/files", {
      subjectType: "invoice",
      subjectId: invoiceId,
      name,
      contentType,
      size
    })
    await browserOf("alan").send(body.upload.url, { method: "PUT", headers: body.upload.headers, body: file })
    await call("alan", `PUT /attachments/files/${body.file.id}/completion`, {})
  }
}

export const textFile = (name: string) => new File(["Billed as agreed."], name, { type: "text/plain" })

/** A picture of one color. */
export async function picture(name: string, color: string): Promise<File> {
  const canvas = new OffscreenCanvas(320, 240)
  const context = canvas.getContext("2d")!
  context.fillStyle = color
  context.fillRect(0, 0, canvas.width, canvas.height)
  return new File([await canvas.convertToBlob({ type: "image/png" })], name, { type: "image/png" })
}

/** Adds a subdomain, which is ready at once. */
export const addSubdomain = async (label: string) => call("ada", "POST /domains", { kind: "subdomain", label })

/** Adds a domain that Ada owns half an hour ago, so it can be checked again. */
export async function addDomain(hostname: string): Promise<string> {
  setClock(minutesAgo(30))
  const { body } = await call("ada", "POST /domains", { kind: "custom", hostname })
  setClock(now)
  return body.domain.id
}

/** Adds a domain that Ada owns. A first check finds its records, and a second one its certificate. */
export async function addReadyDomain(hostname: string): Promise<void> {
  const id = await addDomain(hostname)
  for (const minutes of [20, 10]) {
    setClock(minutesAgo(minutes))
    await call("ada", `POST /domains/${id}/checks`, {})
  }
  setClock(now)
}

/** Lets the ten minutes pass that a domain waits between checks. */
export const waitToCheck = () => setClock(new Date(Date.now() + 10 * 60_000))

/** Adds a webhook as Ada, and gives back its id. */
export async function addWebhook(url: string, events = ["*"]): Promise<string> {
  const { body } = await call("ada", "POST /webhooks/destinations", { url, events })
  return body.destination.id
}

/** Adds a webhook to a system that's down, which misses that an invoice was paid and what someone said about it. */
export async function addFailingWebhook(description: string): Promise<void> {
  const id = await addWebhook("https://down.example.com/webhooks", ["invoice.paid", "comment.created"])
  await call("ada", `PATCH /webhooks/destinations/${id}`, { description })
  await as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "paid" } }))
  await call("grace", "POST /comments/threads", {
    subjectType: "invoice",
    subjectId: "inv-1010",
    comment: { body: "They asked for a copy." }
  })
  await app.deliverEvents()
}

/** Adds a queue at a Cloudflare account that stopped taking its token, and has an event for it. */
export async function addRefusedQueue(description: string): Promise<void> {
  await call("ada", "POST /webhooks/destinations", {
    description,
    events: ["*"],
    queue: {
      type: "cloudflareQueues",
      accountId: closedAccountId,
      queueId: "f".repeat(32),
      apiToken: "a-token-that-stopped-working"
    }
  })
  await as("ada", async () => setInvoiceStatus({ data: { id: "inv-1009", status: "paid" } }))
  // A queue gets what happens in a second together.
  setClock(new Date(Number(now) + 5000))
  await app.deliverEvents()
}

/** Has a payment come in at the studio's Stripe account. */
export async function pay(path: string, paid: Parameters<typeof payment>[0]): Promise<void> {
  await browserOf(null).send(path, await payment(paid))
}

/** Sends a webhook the example of an event as Ada. */
export const sendTestTo = async (webhookId: string, type: string) =>
  call("ada", `POST /webhooks/destinations/${webhookId}/deliveries`, { type })
