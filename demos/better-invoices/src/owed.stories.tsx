import type { Meta, StoryObj } from "@storybook/react-vite"
import { getRouteApi } from "@tanstack/react-router"
import { section, seenBy } from "../.storybook/section"
import { Owed } from "./invoice-list"

const list = getRouteApi("/invoices/")

const meta = {
  title: "Invoices/Owed to you",
  component: Owed,
  ...section,
  parameters: seenBy({ who: "ada", on: "/invoices" }),
  args: { invoices: [] }
} satisfies Meta<typeof Owed>

export default meta
type Story = StoryObj<typeof meta>

function OwedOnTheList() {
  return <Owed invoices={list.useLoaderData()} />
}

export const InTwoCurrencies: Story = { render: () => <OwedOnTheList /> }

export const NothingOwed: Story = {}
