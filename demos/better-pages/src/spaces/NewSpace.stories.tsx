import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Start a space",
  ...page,
  args: { who: "noor", open: () => "/new-space" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const FirstSpace: Story = {}

export const AnotherSpace: Story = { args: { who: "ada" } }

export const OpensTheNewSpace: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Name" }), "Night school{Enter}")

    expect(await canvas.findByRole("heading", { name: "Night school" })).toBeVisible()
    expect(await canvas.findByText("No pages yet")).toBeVisible()
  }
}
