import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { addFailingWebhook, addRefusedQueue, addWebhook, sendTestTo } from "../.storybook/samples"
import { openRole } from "../test/amazon"
import { connectionStringOf } from "../test/azure"
import { call } from "../test/visitor"

const shop = "https://shop.example.com/webhooks"

const meta = {
  title: "Pages/Webhooks",
  ...page,
  args: { who: "ada", at: "/settings/webhooks" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

async function someWebhooks() {
  await sendTestTo(await addWebhook(shop), "invoice.paid")
  const id = await addWebhook("https://books.example.com/better-invoices", ["invoice.paid", "invoice.unpaid"])
  await call("ada", `PATCH /webhooks/destinations/${id}`, { description: "Accounting", status: "paused" })
}

export const NoWebhooks: Story = {}

export const OnAndPaused: Story = { args: { before: someWebhooks } }

export const ForSomeoneElse: Story = { args: { who: "grace", before: someWebhooks } }

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/webhooks/destinations", { status: 503 })
}

export const AddsOneForSomeEvents: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Add webhook" }))
    await userEvent.type(await canvas.findByRole("textbox", { name: "Name" }), "Shop")
    const field = canvas.getByRole("textbox", { name: /^Address/ })
    await userEvent.type(field, "ftp://shop.example.com{Enter}")
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"))
    await waitFor(() => expect(field).toHaveFocus())

    await userEvent.clear(field)
    await userEvent.type(field, shop)
    await userEvent.click(canvas.getByRole("radio", { name: "Only the ones you choose" }))
    await userEvent.click(await canvas.findByRole("checkbox", { name: "An invoice is paid" }))
    await userEvent.click(canvas.getByRole("button", { name: "Add webhook" }))

    const secret = within(await screen.findByRole("dialog", { name: "Save this secret" }))
    expect(secret.getByText(/^whsec_/)).toBeVisible()
    await userEvent.click(secret.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Shop" })).toHaveFocus())
    expect(canvas.getByText("An invoice is paid")).toBeVisible()
  }
}

export const AddsACloudflareQueue: Story = {
  args: { at: "/settings/webhooks/new" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "A queue" }))
    await userEvent.click(await canvas.findByRole("radio", { name: "Cloudflare Queues" }))
    await userEvent.type(canvas.getByRole("textbox", { name: /^Account ID/ }), "0123456789abcdef0123456789abcdef")
    await userEvent.type(canvas.getByRole("textbox", { name: /^Queue ID/ }), "fedcba9876543210fedcba9876543210")
    await userEvent.type(canvas.getByLabelText(/^API token/), "a-token-for-this-story-only{Enter}")
    expect(await canvas.findByRole("heading", { name: "Cloudflare Queues, queue ID ends in 3210" })).toBeVisible()
    await userEvent.click(await canvas.findByRole("button", { name: "Send test" }))
    expect(await canvas.findByText(/^Answered 200 in \d+ ms$/, { selector: "output" })).toBeVisible()
    expect(canvas.queryByRole("heading", { name: "Secret" })).toBeNull()
  }
}

export const AddsAnAmazonQueue: Story = {
  args: { at: "/settings/webhooks/new" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "A queue" }))
    const role = canvas.getByRole("textbox", { name: /^Role ARN/ })
    await userEvent.type(
      canvas.getByRole("textbox", { name: /^Queue URL/ }),
      "https://sqs.eu-west-1.amazonaws.com/111122223333/paid-invoices"
    )
    expect(await canvas.findByRole("link", { name: "Create the role at Amazon" })).toBeVisible()
    await userEvent.type(role, `${openRole}{Enter}`)
    expect(await canvas.findByText(/^This role also works without the external ID/)).toBeVisible()
    await waitFor(() => expect(role).toHaveFocus())

    await userEvent.clear(role)
    await userEvent.type(role, "arn:aws:iam::111122223333:role/paid-invoices{Enter}")
    expect(await canvas.findByRole("heading", { name: "Amazon SQS, queue paid-invoices" })).toBeVisible()
    await userEvent.click(await canvas.findByRole("button", { name: "Send test" }))
    expect(await canvas.findByText(/^Answered 200 in \d+ ms$/, { selector: "output" })).toBeVisible()
  }
}

export const AddsAnAmazonQueueByHand: Story = {
  args: { at: "/settings/webhooks/new" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "A queue" }))
    const queue = canvas.getByRole("textbox", { name: /^Queue URL/ })
    await userEvent.click(canvas.getByRole("button", { name: "Create the role at Amazon" }))
    expect(await canvas.findByText("Enter the URL of a standard queue first.")).toBeVisible()
    await waitFor(() => expect(queue).toHaveFocus())
    await userEvent.type(queue, "https://sqs.eu-west-1.amazonaws.com/111122223333/paid-invoices")

    await userEvent.click(canvas.getByRole("button", { name: "Set it up yourself" }))
    await userEvent.click(await canvas.findByRole("button", { name: "Copy Permission policy" }))
    expect(await screen.findByText("Permission policy copied")).toBeVisible()
    expect(await navigator.clipboard.readText()).toContain("arn:aws:sqs:eu-west-1:111122223333:paid-invoices")
  }
}

export const AddsAnAzureQueue: Story = {
  args: { at: "/settings/webhooks/new" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "A queue" }))
    await userEvent.click(await canvas.findByRole("radio", { name: "Azure Service Bus" }))
    const field = await canvas.findByLabelText(/^Connection string/)
    await userEvent.type(field, "paid-invoices{Enter}")
    expect(await canvas.findByText(/^Copy the whole primary connection string from Azure\./)).toBeVisible()
    await waitFor(() => expect(field).toHaveFocus())
    await userEvent.clear(field)
    await userEvent.type(field, `${connectionStringOf("paid-invoices")}{Enter}`)
    const heading = await canvas.findByRole("heading", { name: "Azure Service Bus, queue paid-invoices" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(canvas.getByText("better-invoices")).toBeVisible()
  }
}

export const ShowsWhatWasSent: Story = {
  args: {
    before: async () => {
      await sendTestTo(await addWebhook(shop), "invoice.paid")
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "shop.example.com/webhooks" }))
    const delivery = await canvas.findByRole("button", { name: /^Delivered An invoice is paid/ })
    delivery.focus()
    await userEvent.keyboard("{Enter}")
    expect(await canvas.findByText(/"type": "invoice.paid"/)).toBeVisible()
    expect(within(canvas.getByRole("list", { name: /^Tries/ })).getByText(/^Answered 200/)).toBeVisible()
    expect(delivery).toHaveFocus()
  }
}

export const ShowsWhatASystemMisses: Story = {
  args: { before: async () => addFailingWebhook("Accounting") },
  play: async ({ canvas, userEvent }) => {
    expect(await canvas.findByText("2 waiting")).toBeVisible()
    await userEvent.click(canvas.getByRole("link", { name: "Accounting" }))
    expect(await canvas.findByText(/, and 2 events are waiting\. Next try: /)).toBeVisible()
    await userEvent.click(canvas.getByRole("link", { name: "Waiting 2" }))
    expect(await canvas.findByRole("button", { name: /Someone writes a comment INV-1010/ })).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: /An invoice is paid INV-1009/ }))
    expect(await canvas.findByRole("link", { name: "Open INV-1009" })).toBeVisible()
  }
}

export const SendsATestThatFails: Story = {
  args: { before: async () => addWebhook("https://down.example.com/webhooks") },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "down.example.com/webhooks" }))
    await userEvent.click(await canvas.findByRole("button", { name: "Send test" }))
    expect(await canvas.findByText(/^Answered 503 in \d+ ms$/, { selector: "output" })).toBeVisible()
    expect(await canvas.findByRole("button", { name: /^Failed A test/ })).toBeVisible()
  }
}

export const NeedsANewToken: Story = {
  args: { before: async () => addRefusedQueue("Warehouse") },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Warehouse" }))
    expect(await canvas.findByText("Cloudflare no longer accepts the API token")).toBeVisible()
    await userEvent.click(canvas.getByRole("link", { name: "Enter a new one" }))
    await waitFor(() => expect(canvas.getByLabelText(/^New API token/)).toHaveFocus())
  }
}
