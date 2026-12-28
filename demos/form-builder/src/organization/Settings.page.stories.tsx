import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Settings",
  ...page,
  args: { who: "Alex", address: "/settings" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const AsksForTheNameBeforeItDeletes: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Delete" }))
    const dialog = within(await screen.findByRole("dialog"))
    const confirm = dialog.getByRole("button", { name: "Delete the organization" })
    await userEvent.type(dialog.getByRole("textbox"), "Harbor Repair")
    await expect(confirm).toBeDisabled()
    await userEvent.type(dialog.getByRole("textbox"), " Café")
    await waitFor(() => expect(confirm).toBeEnabled())
  }
}
