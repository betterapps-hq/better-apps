import type { Meta, StoryObj } from "@storybook/react-vite"
import { eq } from "drizzle-orm"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../.storybook/page"
import { db } from "../test/firstStart"
import { ownerOf } from "../test/organizations"
import { invoice } from "./db/schema"

const meta = {
  title: "Pages/Invoices",
  ...page,
  args: { who: "ada", at: "/invoices" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>
type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"]

/** The customers in a group, from top to bottom. */
const customersIn = (canvas: Canvas, group: string) =>
  within(canvas.getByRole("region", { name: group }))
    .getAllByRole("link")
    .map((link) => link.textContent)

export const OneWaitsForYou: Story = {}

export const NothingWaitsForYou: Story = { args: { who: "grace" } }

export const Paid: Story = { args: { at: "/invoices?view=paid" } }

export const NothingMatches: Story = { args: { at: "/invoices?q=lighthouse" } }

export const OnlyPaidOnesMatch: Story = { args: { at: "/invoices?q=INV-1001" } }

export const AllCaughtUp: Story = {
  args: { before: async () => db.update(invoice).set({ status: "paid", paidOn: "2026-11-05" }) }
}

export const NothingPaidYet: Story = {
  args: { at: "/invoices?view=paid", before: async () => db.delete(invoice).where(eq(invoice.status, "paid")) }
}

export const SearchesAndClears: Story = {
  play: async ({ canvas, userEvent }) => {
    const search = await canvas.findByRole("searchbox", { name: "Search invoices" })
    await userEvent.type(search, "hbor")
    expect(await canvas.findByText("No open invoices match")).toBeVisible()
    // The letters that were left out go in the middle, where the caret is.
    await userEvent.type(search, "ar", { initialSelectionStart: 1, initialSelectionEnd: 1 })
    expect(search).toHaveValue("harbor")
    await waitFor(() => expect(customersIn(canvas, "Sent")).toEqual(["Harbor Light Bakery"]))

    await userEvent.clear(search)
    await userEvent.type(search, "lighthouse")
    await userEvent.click(await canvas.findByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(await canvas.findByRole("region", { name: "Waiting for you" })).toBeVisible()
  }
}

export const SortsFromTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const sort = await canvas.findByRole("button", { name: "Sort by: Date" })
    sort.focus()
    await userEvent.keyboard("{Enter}")
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Date" })).toHaveFocus())
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}")

    await waitFor(() => expect(sort).toHaveAccessibleName("Sort by: Customer"))
    const sent = customersIn(canvas, "Sent")
    expect(sent).toHaveLength(4)
    expect(sent).toEqual(sent.toSorted())
    await waitFor(() => expect(sort).toHaveFocus())
  }
}

export const OpensAnInvoiceAndComesBack: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: "Harbor Light Bakery" }))
    expect(await canvas.findByRole("heading", { level: 1, name: "INV-1009" })).toBeVisible()

    await userEvent.click(canvas.getByRole("link", { name: "All invoices" }))
    expect(await canvas.findByRole("heading", { level: 1, name: "Invoices" })).toBeVisible()
  }
}

export const NewOrganization: Story = { args: { who: async () => ownerOf("Corner Bakery", "Sam") } }
