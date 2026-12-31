import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"

/** The organization menu, and the dialog that makes one, in the sidebar of the invoices. */
const meta = {
  title: "Pages/Organization menu",
  ...page,
  args: { who: "grace", at: "/invoices" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

const menu = { name: "Organization: Better Apps Studio Better Invoices" }

export const Open: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", menu))
    expect(await screen.findByRole("menuitemradio", { name: "Better Apps Studio" })).toBeChecked()
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Hopper Bookkeeping" })).toBeVisible())
  }
}

export const Switches: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", menu))
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Hopper Bookkeeping" }))
    expect(
      await canvas.findByRole("button", { name: "Organization: Hopper Bookkeeping Better Invoices" })
    ).toBeVisible()
  }
}

export const NewOrganizationRefused: Story = {
  play: async ({ canvas, userEvent }) => {
    api.post("*/api/auth/organization/create", { status: 503 })
    await userEvent.click(await canvas.findByRole("button", menu))
    await userEvent.click(await screen.findByRole("menuitem", { name: "New organization" }))
    await userEvent.type(await screen.findByRole("textbox", { name: "Name" }), "Corner Bakery")
    await userEvent.click(screen.getByRole("button", { name: "Create organization" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t work. Try again in a moment.")
  }
}
