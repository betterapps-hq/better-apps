import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Forgot password",
  ...page,
  args: { who: null, open: () => "/forgot-password" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const AsksForTheEmail: Story = {}

export const SendsTheLink: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Email" }), "grace@example.com{Enter}")

    expect(await canvas.findByRole("heading", { name: "Check your email" })).toBeVisible()
    expect(await canvas.findByText(/^If grace@example.com has an account/)).toBeVisible()
  }
}
