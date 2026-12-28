import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../.storybook/page"
import { pay } from "../.storybook/samples"
import { connectStripe } from "../test/steps"
import { stripeSecret } from "../test/stripe"

const meta = {
  title: "Pages/Stripe connection",
  ...page,
  args: { who: "ada", at: "/settings/webhooks" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

/** What INV-1009 is for, in cents. */
const amount = 77_015

export const ConnectsStripe: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Connect Stripe" }))
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Stripe" })).toHaveFocus())
    expect(await canvas.findByText("Needs its secret")).toBeVisible()
    const secret = canvas.getByLabelText(/^Signing secret/)
    await userEvent.type(secret, "{Enter}")
    await waitFor(() => expect(secret).toHaveAttribute("aria-invalid", "true"))
    await userEvent.type(secret, `${stripeSecret}{Enter}`)
    expect(await canvas.findByText("Nothing received yet")).toBeVisible()
    expect(secret).toHaveValue("")
  }
}

export const RecordsPayments: Story = {
  args: {
    before: async () => {
      const { path } = await connectStripe(stripeSecret)
      await pay(path, { invoice: "INV-1013", amount: 100, id: "evt_1" })
      await pay(path, { invoice: "INV-1009", amount, id: "evt_2" })
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Stripe" }))
    expect(await canvas.findByText("INV-1013 is still a draft.")).toBeVisible()
    const recorded = await canvas.findByRole("button", { name: /^A payment Recorded/ })
    recorded.focus()
    await userEvent.keyboard("{Enter}")
    expect(await canvas.findByText(/"invoice": "INV-1009"/)).toBeVisible()
    expect(recorded).toHaveFocus()
  }
}

export const HasTheWrongSecret: Story = {
  args: {
    before: async () => {
      const { path } = await connectStripe("whsec_of_another_address")
      await pay(path, { invoice: "INV-1009", amount })
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Stripe" }))
    expect(await canvas.findByText(/^The last thing we got wasn’t signed with this secret/)).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "Disconnect" }))
    const question = within(await screen.findByRole("dialog", { name: "Disconnect Stripe?" }))
    await userEvent.click(question.getByRole("button", { name: "Disconnect Stripe" }))
    expect(await canvas.findByRole("heading", { name: "Stripe isn’t connected" })).toBeVisible()
  }
}
