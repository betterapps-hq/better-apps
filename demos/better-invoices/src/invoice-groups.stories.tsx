import type { Meta, StoryObj } from "@storybook/react-vite"
import { getRouteApi } from "@tanstack/react-router"
import { section, seenBy } from "../.storybook/section"
import { InvoiceGroups, viewOf, type InvoiceOrder, type InvoiceView } from "./invoice-list"

const list = getRouteApi("/invoices/")

interface ListProps {
  view: InvoiceView
  order: InvoiceOrder
}

/** The groups in one half of the list, with the sample invoices. */
function List({ view, order }: ListProps) {
  const invoices = list.useLoaderData()
  return (
    <div className="invoice-list">
      <div className="list-groups">
        <InvoiceGroups invoices={invoices.filter((invoice) => viewOf(invoice) === view)} order={order} />
      </div>
    </div>
  )
}

const meta = {
  title: "Invoices/Groups",
  component: List,
  ...section,
  parameters: seenBy({ who: "ada", on: "/invoices" }),
  args: { view: "open", order: "date" }
} satisfies Meta<typeof List>

export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = {}

export const PaidByMonth: Story = { args: { view: "paid" } }

export const LargestFirst: Story = { args: { order: "amount" } }
