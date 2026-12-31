import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { OfInvoice, section, seenBy } from "../.storybook/section"
import { visitorOf } from "../test/steps"
import { InvoiceSummary } from "./invoice-summary"

/** The summary of an open invoice. */
const Summary = () => <OfInvoice>{(invoice) => <InvoiceSummary invoice={invoice} />}</OfInvoice>

const meta = {
  title: "Invoice/Summary",
  component: Summary,
  ...section
} satisfies Meta<typeof Summary>

export default meta
type Story = StoryObj<typeof meta>

export const Draft: Story = { parameters: seenBy({ who: "alan", on: "/invoices/inv-1013" }) }

export const Sent: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1009" }) }

export const DaysLate: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1003" }) }

export const Paid: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1010" }) }

export const ForAVisitor: Story = {
  parameters: seenBy({ who: async () => visitorOf("inv-1009", "view"), on: "/invoices/inv-1009" })
}

export const UndoesAPayment: Story = {
  parameters: seenBy({ who: "grace", on: "/invoices/inv-1010" }),
  play: async ({ canvas, userEvent }) => {
    const more = await canvas.findByRole("button", { name: "More actions" })
    more.focus()
    await userEvent.keyboard("{Enter}")
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Undo payment" })).toHaveFocus())
    await userEvent.keyboard("{Enter}")

    expect(await screen.findByText("Payment for INV-1010 removed")).toBeInTheDocument()
    expect(await canvas.findByRole("button", { name: "Record payment" })).toBeVisible()
    expect(canvas.getByText("Amount due")).toBeVisible()
  }
}
