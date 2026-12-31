import { invitation } from "@schema"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { db } from "void/db"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Join",
  ...page,
  args: { address: async () => `/join/${(await db.select().from(invitation))[0]?.id}` }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Join the team" }))
    await expect(await canvas.findByText("Enter your name.")).toBeVisible()
  }
}

export const NotThereAnymore: Story = { args: { address: "/join/gone" } }

export const ForSomeoneElse: Story = { args: { who: "Nadia" } }
