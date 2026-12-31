import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { page, type PageArgs } from "../.storybook/page"
import { demoPassword } from "./demo-users"

const meta = {
  title: "Pages/Sign in",
  ...page,
  args: { who: null, at: "/sign-in" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const SignedOut: Story = {}

export const SignsInAfterAWrongPassword: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Email" }), "grace@example.com")
    const password = canvas.getByLabelText(/^Password/)
    await userEvent.type(password, "not-her-password{Enter}")
    expect(await canvas.findByRole("alert")).toHaveTextContent("Invalid email or password")
    expect(password).toHaveAccessibleDescription("Invalid email or password")

    await userEvent.clear(password)
    await userEvent.type(password, `${demoPassword}{Enter}`)
    expect(await canvas.findByRole("heading", { level: 1, name: "Invoices" })).toBeVisible()
    expect(canvas.getByRole("button", { name: "Account: Grace Hopper Accountant" })).toBeVisible()
  }
}

export const ReturnsToThePageThatAskedForIt: Story = {
  args: { at: "/notes" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Sign in as Ada Lovelace/ }))
    await waitFor(() => expect(canvas.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible())
  }
}
