import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = { title: "Pages/You", ...page, args: { who: "ada", open: () => "/you" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const WithAnAccount: Story = {}

export const AsAGuest: Story = { args: { who: "dorothy" } }

export const SignsOut: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Sign out" }))

    expect(await canvas.findByRole("heading", { name: "Write it together" })).toBeVisible()
  }
}
