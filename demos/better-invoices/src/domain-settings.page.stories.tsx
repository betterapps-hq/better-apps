import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { addDomain, addReadyDomain, addSubdomain, waitToCheck } from "../.storybook/samples"

const meta = {
  title: "Pages/Domains",
  ...page,
  args: { who: "ada", at: "/settings/domains" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

async function someDomains() {
  await addSubdomain("acme")
  await addReadyDomain("go.acme.com")
  await addDomain("links.acme.com")
}

export const NoDomains: Story = {}

export const ReadyAndPending: Story = { args: { before: someDomains } }

export const ForSomeoneWhoOnlyReads: Story = { args: { who: "grace", before: someDomains } }

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/domains", { status: 503 })
}

export const AddsASubdomain: Story = {
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByRole("textbox", { name: "Subdomain" })
    await userEvent.type(field, "acme widgets{Enter}")
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"))
    expect(field).toHaveAccessibleDescription(expect.stringContaining("Use only letters, numbers and hyphens."))

    await userEvent.clear(field)
    await userEvent.type(field, "acme{Enter}")
    const added = within(await canvas.findByRole("article", { name: "acme.better-invoices.localhost" }))
    expect(added.getByText("Ready")).toBeVisible()
    expect(added.getByText("Primary")).toBeVisible()
    // The list updates before the async submit finishes and resets the form.
    await waitFor(() => expect(field).toHaveValue(""))
    expect(field).not.toHaveAttribute("aria-invalid", "true")
  }
}

export const ChecksADomainUntilItIsReady: Story = {
  args: { before: async () => addDomain("links.acme.com") },
  play: async ({ canvas, userEvent }) => {
    const domain = within(await canvas.findByRole("article", { name: "links.acme.com" }))
    const check = domain.getByRole("button", { name: "Check now links.acme.com" })
    await userEvent.click(check)
    expect(await screen.findByText("Checked links.acme.com")).toBeInTheDocument()
    expect(domain.getAllByText("Found")[0]).toBeVisible()

    waitToCheck()
    await userEvent.click(check)
    expect(await domain.findByText("Ready")).toBeVisible()
    expect(domain.queryByRole("region", { name: "DNS records for links.acme.com" })).toBeNull()
  }
}

export const RemovesADomain: Story = {
  args: { before: async () => addSubdomain("acme") },
  play: async ({ canvas, userEvent }) => {
    const remove = await canvas.findByRole("button", { name: "Remove acme.better-invoices.localhost" })
    await userEvent.click(remove)
    await screen.findByRole("dialog", { name: "Remove acme.better-invoices.localhost?" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(remove).toHaveFocus())

    await userEvent.keyboard("{Enter}")
    const question = within(await screen.findByRole("dialog"))
    await userEvent.click(question.getByRole("button", { name: "Remove domain" }))
    expect(await canvas.findByRole("heading", { name: "No domains yet" })).toBeVisible()
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Your domains" })).toHaveFocus())
  }
}
