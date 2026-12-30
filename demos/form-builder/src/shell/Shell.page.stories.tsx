import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Around every page",
  ...page,
  args: { who: "Theo", address: "/" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const Organizations: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Organization:/ }))
    const item = await screen.findByRole("menuitem", { name: "New organization" })
    // The menu is see-through in its first frame.
    await waitFor(() => expect(item).toBeVisible())
  }
}

export const OrganizationsOnAPhone: Story = { ...Organizations, globals: onPhone }

export const NewOrganization: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Organization:/ }))
    await userEvent.click(await screen.findByRole("menuitem", { name: "New organization" }))
    const dialog = within(await screen.findByRole("dialog", { name: "New organization" }))
    await userEvent.type(dialog.getByLabelText(/^Name/), "Garden Club")
    await expect(await dialog.findByText("It’s free to take. You can use your own domain later.")).toBeVisible()
  }
}

export const TurnsDark: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Your account/ }))
    const dark = await screen.findByRole("menuitemradio", { name: "Dark" })
    await userEvent.click(dark)
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
    await expect(dark).toBeVisible()
  }
}
