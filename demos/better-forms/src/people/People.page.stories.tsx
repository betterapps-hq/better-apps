import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/People",
  ...page,
  args: { who: "Alex", address: "/people" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const AsAnOwner: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const AsAMember: Story = { args: { who: "Theo" } }

export const ChangesARole: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Role of Theo Lang: Member" }))
    await userEvent.click(await screen.findByRole("menuitemradio", { name: /^Admin/ }))
    const role = await canvas.findByRole("button", { name: "Role of Theo Lang: Admin" })
    await waitFor(() => expect(role).toHaveFocus())
  }
}

export const InvitesSomeone: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(/^Their email/), "sam@example.com")
    await userEvent.click(canvas.getByRole("button", { name: "Make the invitation" }))
    await expect(await canvas.findByRole("heading", { name: "The invitation is ready" })).toBeVisible()
  }
}
