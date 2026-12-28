import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { onLaptop, onPhone, onTablet, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Home",
  ...page,
  args: { who: "Alex", address: "/" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const Forms: Story = {}

export const FormsOnAPhone: Story = { globals: onPhone }

export const FormsOnATablet: Story = { globals: onTablet }

export const FormsOnASmallLaptop: Story = { globals: onLaptop }

export const FormsInTheDark: Story = { globals: { theme: "dark" } }

export const FindsAForm: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("searchbox"), "saturday")
    await waitFor(() => expect(canvas.queryByRole("link", { name: "What’s broken?" })).not.toBeInTheDocument())
    await expect(canvas.getByRole("link", { name: "Volunteer on a Saturday" })).toBeVisible()
  }
}

export const AsksBeforeItDeletes: Story = {
  play: async ({ canvas, userEvent }) => {
    const more = await canvas.findByRole("button", { name: "More for What’s broken?" })
    await userEvent.click(more)
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
    const dialog = await screen.findByRole("dialog")
    await expect(within(dialog).getByRole("button", { name: "Delete the form" })).toBeDisabled()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(more).toHaveFocus())
  }
}

export const Templates: Story = { args: { address: "/new" } }

export const TemplatesOnAPhone: Story = { args: { address: "/new" }, globals: onPhone }

export const StartsAForm: Story = {
  args: { address: "/new" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Blank/ }))
    await waitFor(async () => expect(await canvas.findByLabelText("The form’s name")).toHaveFocus())
  }
}
