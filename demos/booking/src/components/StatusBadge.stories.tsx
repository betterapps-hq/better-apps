import type { Meta, StoryObj } from "@storybook/react-vite"
import { StatusBadge } from "./StatusBadge"

const meta = {
  title: "Components/Status badge",
  component: StatusBadge,
  args: { tone: "brand", children: "Confirmed" }
} satisfies Meta<typeof StatusBadge>

export default meta
type Story = StoryObj<typeof meta>

export const Confirmed: Story = {}

export const Finished: Story = { args: { tone: "neutral", children: "Finished" } }

export const Waiting: Story = { args: { tone: "warning", children: "To confirm" } }

export const Cancelled: Story = { args: { tone: "destructive", children: "Cancelled" } }
