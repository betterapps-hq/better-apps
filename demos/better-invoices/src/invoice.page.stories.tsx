import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { addFiles, textFile } from "../.storybook/samples"
import { visitorOf } from "../test/steps"

const meta = {
  title: "Pages/Invoice",
  ...page,
  args: { who: "ada", at: "/invoices/inv-1014" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const WaitingForYourApproval: Story = {}

export const DraftWithAFile: Story = {
  args: { who: "alan", at: "/invoices/inv-1013", before: async () => addFiles("inv-1013", textFile("quote.txt")) }
}

export const Sent: Story = { args: { who: "grace", at: "/invoices/inv-1009" } }

export const Overdue: Story = { args: { who: "alan", at: "/invoices/inv-1003" } }

export const Paid: Story = { args: { who: "grace", at: "/invoices/inv-1010" } }

export const SharedForViewing: Story = {
  args: { who: async () => visitorOf("inv-1009", "view"), at: "/invoices/inv-1009" }
}

export const SharedForCommenting: Story = {
  args: { who: async () => visitorOf("inv-1009", "comment"), at: "/invoices/inv-1009" }
}

export const NotFound: Story = { args: { at: "/invoices/inv-9999" } }

export const RecordsAPayment: Story = {
  args: { who: "grace", at: "/invoices/inv-1009" },
  play: async ({ canvas, userEvent }) => {
    const record = await canvas.findByRole("button", { name: "Record payment" })
    await userEvent.click(record)
    await screen.findByRole("dialog", { name: "Record payment for INV-1009?" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(record).toHaveFocus())

    await userEvent.keyboard("{Enter}")
    const question = within(await screen.findByRole("dialog", { name: "Record payment for INV-1009?" }))
    expect(question.getByText("Harbor Light Bakery paid $770.15 in full today.")).toBeInTheDocument()
    await userEvent.click(question.getByRole("button", { name: "Record payment" }))

    expect(await screen.findByText("INV-1009 marked as paid")).toBeInTheDocument()
    await waitFor(() => expect(canvas.getByRole("heading", { level: 1, name: "INV-1009" })).toHaveFocus())
    await waitFor(() => expect(canvas.queryByRole("button", { name: "Record payment" })).toBeNull())
  }
}

export const LoadsAgainAfterAFailure: Story = {
  args: { who: "grace", at: "/invoices/inv-1012" },
  beforeEach: () => void api.get("*/api/apps/attachments", { status: 503 }),
  play: async ({ canvas, userEvent }) => {
    const files = within(await canvas.findByRole("region", { name: "Files" }))
    const again = await files.findByRole("button", { name: "Try again" })
    api.reset()
    await userEvent.click(again)

    expect(await files.findByRole("button", { name: /^Add files/ })).toBeVisible()
    expect(files.queryByRole("button", { name: "Try again" })).toBeNull()
  }
}
