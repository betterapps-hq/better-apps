import type { Domain } from "@better-apps/domains/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, screen, waitFor, within } from "storybook/test"
import { inApp } from "../../.storybook/section"
import { DomainCard } from "./DomainCard"

const [ownership, routing] = [
  {
    type: "TXT",
    name: "_better-booking.book.hollisstreet.com",
    value: "verify=4f1c0a7d",
    purpose: "ownership",
    found: false
  },
  { type: "CNAME", name: "book.hollisstreet.com", value: "domains.betterbooking.app", purpose: "routing", found: false }
] as const satisfies Domain["records"]

const added: Domain = {
  id: "book",
  hostname: "book.hollisstreet.com",
  kind: "custom",
  status: "pending",
  certificate: "pending",
  primary: false,
  records: [ownership, routing],
  error: null,
  createdAt: new Date("2027-01-04T07:55:00Z"),
  lastCheckedAt: null,
  nextCheckAt: new Date("2027-01-04T08:01:00Z"),
  verifiedAt: null
}

const ready: Domain = {
  ...added,
  status: "active",
  certificate: "active",
  records: [
    { ...ownership, found: true },
    { ...routing, found: true }
  ],
  lastCheckedAt: new Date("2027-01-04T07:58:00Z"),
  nextCheckAt: null,
  verifiedAt: new Date("2027-01-04T07:58:00Z")
}

const meta = {
  title: "Domains/Domain card",
  component: DomainCard,
  decorators: [inApp],
  args: {
    domain: added,
    address: "https://book.hollisstreet.com",
    domains: { check: fn(async () => ready), remove: fn(async () => undefined), setPrimary: fn(async () => ready) },
    call: undefined,
    canManage: true,
    now: new Date("2027-01-04T08:00:00Z")
  }
} satisfies Meta<typeof DomainCard>

export default meta
type Story = StoryObj<typeof meta>

export const JustAdded: Story = {}

export const OneRecordFound: Story = {
  args: {
    domain: {
      ...added,
      records: [{ ...ownership, found: true }, routing],
      lastCheckedAt: new Date("2027-01-04T07:58:00Z")
    }
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("row", { name: /^TXT/ })).toHaveTextContent(/Found$/)
    await expect(canvas.getByRole("row", { name: /^CNAME/ })).toHaveTextContent(/Not found$/)
  }
}

export const Checking: Story = {
  args: { call: "check" },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Checking book.hollisstreet.com" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  }
}

export const CertificateRefused: Story = {
  args: {
    domain: {
      ...ready,
      status: "failed",
      certificate: "failed",
      error: "The certificate was refused. Remove the domain’s CAA record, then check again.",
      verifiedAt: null
    }
  }
}

export const Ready: Story = { args: { domain: ready } }

export const Primary: Story = { args: { domain: { ...ready, primary: true } } }

export const SeenByAHost: Story = { args: { domain: ready, canManage: false } }

export const IsRemovedOnlyAfterAYes: Story = {
  args: { domain: ready },
  play: async ({ args, canvas, userEvent }) => {
    const removeIt = async () => {
      await userEvent.click(canvas.getByRole("button", { name: "More for book.hollisstreet.com" }))
      await userEvent.click(await screen.findByRole("menuitem", { name: "Remove" }))
      return within(await screen.findByRole("alertdialog", { name: "Remove book.hollisstreet.com?" }))
    }
    await userEvent.click((await removeIt()).getByRole("button", { name: "Keep it" }))
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    })
    await expect(args.domains.remove).not.toHaveBeenCalled()

    await userEvent.click((await removeIt()).getByRole("button", { name: "Remove domain" }))
    await expect(args.domains.remove).toHaveBeenCalledExactlyOnceWith({ domainId: "book" })
  }
}
