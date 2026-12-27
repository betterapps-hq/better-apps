import type { Meta, StoryObj } from "@storybook/react-vite"
import { StatusLabel } from "./components"

const meta = {
  title: "Invoices/Status",
  component: StatusLabel
} satisfies Meta<typeof StatusLabel>

export default meta
type Story = StoryObj<typeof meta>

export const Draft: Story = { args: { status: "draft" } }

export const Sent: Story = { args: { status: "sent" } }

export const Overdue: Story = { args: { status: "overdue" } }

export const Paid: Story = { args: { status: "paid" } }
