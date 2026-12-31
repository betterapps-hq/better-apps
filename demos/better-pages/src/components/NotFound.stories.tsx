import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Not found",
  ...page,
  args: { who: "ada", open: () => "/nothing/here" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NothingAtThisAddress: Story = {}

export const GoesBackToThePages: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Go to your pages" }))

    expect(await canvas.findByRole("heading", { name: "Open day" })).toBeVisible()
  }
}
