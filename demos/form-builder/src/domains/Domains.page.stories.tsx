import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, within } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Domains",
  ...page,
  args: { who: "Alex", address: "/domains" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const ConnectsADomain: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Add a domain" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Add a domain" }))
    await userEvent.type(dialog.getByLabelText(/^Domain/), "soon.example.com")
    await userEvent.click(dialog.getByRole("button", { name: "Next" }))
    await expect(await canvas.findByRole("heading", { name: "Connect soon.example.com" })).toBeVisible()
  }
}

export const ConnectsADomainOnAPhone: Story = { ...ConnectsADomain, globals: onPhone }
