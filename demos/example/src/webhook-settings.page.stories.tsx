import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { addWebhook, sendTestTo } from "../.storybook/samples"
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
  await addWebhook(shop)
  const id = await addWebhook("https://books.example.com/better-invoices", ["invoice.paid", "invoice.unpaid"])
  await call("ada", `PATCH /webhooks/destinations/${id}`, { status: "paused" })
}

export const NoWebhooks: Story = {}

export const OnAndPaused: Story = { args: { before: someWebhooks } }

export const ForSomeoneElse: Story = { args: { who: "grace", before: someWebhooks } }

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/webhooks/destinations", { status: 503 })
}

export const AddsOneForSomeEvents: Story = {
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByRole("textbox", { name: /^Address/ })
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
    const added = within(await canvas.findByRole("article", { name: shop }))
    expect(added.getByText("invoice.paid")).toBeVisible()
  }
}

export const AddsACloudflareQueue: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "A Cloudflare queue" }))
    await userEvent.type(canvas.getByRole("textbox", { name: /^Account ID/ }), "0123456789abcdef0123456789abcdef")
    await userEvent.type(canvas.getByRole("textbox", { name: /^Queue ID/ }), "fedcba9876543210fedcba9876543210")
    await userEvent.type(canvas.getByLabelText(/^API token/), "a-token-for-this-story-only{Enter}")
    const added = await canvas.findByRole("article", { name: "Cloudflare queue fedcba9876543210fedcba9876543210" })
    await userEvent.click(within(added).getByRole("link"))

    await userEvent.click(await canvas.findByRole("button", { name: "Send test" }))
    expect(await canvas.findByText(/^Answered 200 in \d+ ms$/, { selector: "output" })).toBeVisible()
    expect(canvas.queryByRole("heading", { name: "Secret" })).toBeNull()
  }
}

export const ShowsWhatWasSent: Story = {
  args: {
    before: async () => {
      await sendTestTo(await addWebhook(shop), "invoice.paid")
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: shop }))
    const delivery = await canvas.findByRole("button", { name: /^An invoice is paid/ })
    delivery.focus()
    await userEvent.keyboard("{Enter}")
    expect(await canvas.findByText(/"type": "invoice.paid"/)).toBeVisible()
    expect(within(canvas.getByRole("list", { name: /^Tries/ })).getByText(/^Answered 200/)).toBeVisible()
    expect(delivery).toHaveFocus()
  }
}

export const SendsATestThatFails: Story = {
  args: { before: async () => addWebhook("https://down.example.com/webhooks") },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "https://down.example.com/webhooks" }))
    await userEvent.click(await canvas.findByRole("button", { name: "Send test" }))
    expect(await canvas.findByText(/^Answered 503 in \d+ ms$/, { selector: "output" })).toBeVisible()
    expect(await canvas.findByRole("button", { name: /^A test Failed/ })).toBeVisible()
  }
}
