import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Create an account",
  ...page,
  args: { who: null, open: () => "/sign-up" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const Visitor: Story = {}

export const GuestInASpace: Story = { args: { who: "dorothy" } }

export const TriesAnotherEmail: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Your name" }), "Mary Jackson")
    await userEvent.type(await canvas.findByRole("textbox", { name: "Email" }), "ada@example.com")
    await userEvent.type(await canvas.findByLabelText(/^Password/), "a long password{Enter}")
    expect(await canvas.findByRole("alert")).toHaveTextContent("User already exists")

    await userEvent.clear(await canvas.findByRole("textbox", { name: "Email" }))
    await userEvent.type(await canvas.findByRole("textbox", { name: "Email" }), "mary@example.com{Enter}")

    // An account starts without a space, so the next thing to do is starting one.
    expect(await canvas.findByRole("heading", { name: "Start a space" })).toBeVisible()
  }
}
