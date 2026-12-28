import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { password } from "../../test/openDay"

const meta = { title: "Pages/Sign in", ...page, args: { who: null, open: () => "/sign-in" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const Visitor: Story = {}

export const TriesAnotherPassword: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Email" }), "ada@example.com")
    await userEvent.type(await canvas.findByLabelText(/^Password/), "not this one{Enter}")
    expect(await canvas.findByRole("alert")).toHaveTextContent("Invalid email or password")
    expect(await canvas.findByRole("textbox", { name: "Email" })).toHaveValue("ada@example.com")

    await userEvent.clear(await canvas.findByLabelText(/^Password/))
    await userEvent.type(await canvas.findByLabelText(/^Password/), `${password}{Enter}`)

    expect(await canvas.findByRole("heading", { name: "Open day" })).toBeVisible()
  }
}
