import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { Browser } from "../../test/browser"
import { emails } from "../../test/site"

const meta = {
  title: "Pages/New password",
  ...page,
  args: { who: null, open: () => "/reset-password" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const LinkExpired: Story = {}

export const ChoosesANewPassword: Story = {
  args: {
    open: async () => {
      const browser = new Browser()
      const asking = { email: "grace@example.com", redirectTo: "/reset-password" }
      await browser.post("/api/auth/request-password-reset", asking)
      const link = /https:\S+/.exec(emails.messages[0]?.text ?? "")?.[0] ?? ""
      const { headers } = await browser.fetch(link)
      const { pathname, search } = new URL(headers.get("location") ?? "")
      return `${pathname}${search}`
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(/^New password/), "another long one{Enter}")

    expect(await canvas.findByRole("heading", { name: "Write it together" })).toBeVisible()
    expect(await screen.findByText("Password saved. Sign in with it.")).toBeVisible()
  }
}
