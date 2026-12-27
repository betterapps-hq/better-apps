import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = { title: "Pages/Domains", ...page, args: { who: "ada", open: () => "/domains" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NoDomains: Story = {}

export const OneReadyAndOneToSetUp: Story = {
  args: {
    open: async (studio) => {
      const { domains } = studio.app.api
      await domains.add({ kind: "subdomain", label: "hollis" }, studio.as("ada"))
      await domains.add({ kind: "custom", hostname: "lessons.example.com" }, studio.as("ada"))
      return "/domains"
    }
  }
}

export const OnASmallLaptop: Story = {
  ...OneReadyAndOneToSetUp,
  globals: { viewport: { value: "smallLaptop" } }
}

export const AddsADomainOnceItIsOne: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Add domain" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Add a domain" }))
    const domain = await dialog.findByLabelText("Domain")
    await userEvent.type(domain, "not a domain{Enter}")
    await expect(await dialog.findByRole("alert")).toBeVisible()
    await expect(domain).toBeInvalid()

    await userEvent.clear(domain)
    await userEvent.type(domain, "book.example.com{Enter}")
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a domain" })).not.toBeInTheDocument())
    await expect(await canvas.findByRole("heading", { level: 2, name: "book.example.com" })).toBeVisible()
    await expect(canvas.getByRole("table", { name: "DNS records for book.example.com" })).toBeVisible()
  }
}
