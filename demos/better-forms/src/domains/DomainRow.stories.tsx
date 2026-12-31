import type { Domain } from "@better-apps/domains/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { inApp } from "../../.storybook/section"
import { DomainRow } from "./DomainRow"

const added: Domain = {
  id: "library",
  hostname: "forms.library.example.com",
  kind: "custom",
  status: "pending",
  certificate: "pending",
  primary: false,
  records: [],
  error: null,
  createdAt: new Date("2027-01-12T14:00:00Z"),
  lastCheckedAt: null,
  nextCheckAt: null,
  verifiedAt: null
}

const meta = {
  title: "Domains/Domain row",
  component: DomainRow,
  decorators: [
    (Story) => (
      <ul className="card domains">
        <Story />
      </ul>
    ),
    inApp
  ],
  args: { domain: added, isUsed: false, about: "Your own. It needs its DNS records first.", onRemove: fn() }
} satisfies Meta<typeof DomainRow>

export default meta
type Story = StoryObj<typeof meta>

export const Waiting: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: /^Connect it/ })).toHaveAttribute("href", "/domains/library")
  }
}

export const Working: Story = {
  args: { domain: { ...added, status: "active" }, isUsed: true, about: "Your own. All 5 forms use it." },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("link")).toBeNull()
    await userEvent.click(canvas.getByRole("button", { name: "Remove forms.library.example.com" }))
    await expect(args.onRemove).toHaveBeenCalledOnce()
  }
}

/** The one that every organization has. It can't be removed. */
export const Free: Story = {
  args: {
    domain: { ...added, kind: "subdomain", status: "active", hostname: "harbor-repair.btap.app" },
    about: "Free with Better Forms. It keeps working too."
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button")).toBeNull()
  }
}

export const NotWorking: Story = {
  args: { domain: { ...added, status: "failed" }, about: "Its records are gone. Add them again." }
}
