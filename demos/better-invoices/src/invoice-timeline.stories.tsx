import type { Meta, StoryObj } from "@storybook/react-vite"
import { getRouteApi } from "@tanstack/react-router"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { OfInvoice, section, seenBy } from "../.storybook/section"
import { visitorOf } from "../test/steps"
import { Timeline } from "./invoice-timeline"

const invoicePage = getRouteApi("/invoices/$invoiceId")

/** The timeline of an open invoice. */
function OpenTimeline() {
  const { activity, plan } = invoicePage.useLoaderData()
  return <OfInvoice>{(invoice) => <Timeline invoice={invoice} activity={activity} plan={plan} />}</OfInvoice>
}

const meta = {
  title: "Invoice/Timeline",
  component: OpenTimeline,
  ...section,
  parameters: seenBy({ who: "ada", on: "/invoices/inv-1012" })
} satisfies Meta<typeof OpenTimeline>

export default meta
type Story = StoryObj<typeof meta>
type Play = Parameters<NonNullable<Story["play"]>>[0]

const handoff = "Sent along with the design system handoff."

/** The thread that says something. */
const threadWith = async ({ canvas }: Pick<Play, "canvas">, words: string) =>
  within((await canvas.findByText(words)).closest("article")!)

export const WithAConversation: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1009" }) }

export const WaitingForApproval: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1014" }) }

export const PaidLate: Story = { parameters: seenBy({ who: "grace", on: "/invoices/inv-1001" }) }

export const ForAVisitorWhoCanComment: Story = {
  parameters: seenBy({ who: async () => visitorOf("inv-1009", "comment"), on: "/invoices/inv-1009" })
}

export const ForAVisitorWhoOnlyReads: Story = {
  parameters: seenBy({ who: async () => visitorOf("inv-1009", "view"), on: "/invoices/inv-1009" })
}

export const PostsAgainAfterAFailure: Story = {
  parameters: seenBy({ who: "alan", on: "/invoices/inv-1013" }),
  play: async ({ canvas, userEvent }) => {
    api.post("*/api/apps/comments/threads", { status: 503 })
    const box = await canvas.findByRole("textbox", { name: "Comment on the invoice" })
    await userEvent.click(box)
    await userEvent.keyboard("Rate agreed by phone")
    await userEvent.click(canvas.getByRole("button", { name: "Comment" }))
    expect(await canvas.findByRole("alert")).toBeVisible()
    expect(box).toHaveTextContent("Rate agreed by phone")

    api.reset()
    await userEvent.click(canvas.getByRole("button", { name: "Comment" }))
    await waitFor(() => expect(box).toHaveTextContent(""))
    // It fades in.
    await waitFor(() => expect(canvas.getByText("Rate agreed by phone")).toBeVisible())
    expect(canvas.queryByRole("alert")).toBeNull()
  }
}

export const MentionsSomeone: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("textbox", { name: "Comment on the invoice" }))
    await userEvent.keyboard("Paid yet, @gr")
    const people = within(await canvas.findByRole("list", { name: "People to mention" }))
    await waitFor(() => expect(people.getAllByRole("button")).toHaveLength(1))
    await userEvent.keyboard("{Enter}")
    await waitFor(() => expect(canvas.queryByRole("list", { name: "People to mention" })).toBeNull())
    await userEvent.keyboard("{Control>}{Enter}{/Control}")

    const mention = await canvas.findByText("@Grace Hopper", { selector: ".comment-body .mention" })
    expect(mention.closest("p")).toHaveTextContent("Paid yet, @Grace Hopper")
  }
}

export const ThinksBetterOfAReply: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const thread = await threadWith(context, handoff)
    await userEvent.click(thread.getByRole("button", { name: "Reply" }))
    await waitFor(() => expect(canvas.getByRole("textbox", { name: "Reply to Grace Hopper" })).toHaveFocus())

    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(canvas.queryByRole("textbox", { name: "Reply to Grace Hopper" })).toBeNull())
    await waitFor(() => expect(thread.getByRole("button", { name: "Reply" })).toHaveFocus())
  }
}

export const ResolvesAThread: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    await userEvent.click((await threadWith(context, handoff)).getByRole("button", { name: "Resolve" }))
    const line = await canvas.findByRole("button", { name: "Resolved, 1 comment" })
    await waitFor(() => expect(line).toHaveFocus())
    expect(canvas.queryByText(handoff)).toBeNull()

    await userEvent.keyboard("{Enter}")
    expect(await canvas.findByText(handoff)).toBeVisible()
    expect(line).toHaveAttribute("aria-expanded", "true")
  }
}

export const DeletesAComment: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const more = (await threadWith(context, handoff)).getByRole("button", { name: /^More for Grace Hopper’s comment/ })
    await userEvent.click(more)
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
    await screen.findByRole("dialog", { name: "Delete this comment and its thread?" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(more).toHaveFocus())

    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(canvas.queryByText(handoff)).toBeNull())
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Timeline" })).toHaveFocus())
  }
}

export const RemovesReactionsWithTheMouse: Story = {
  play: async (context) => {
    const { userEvent } = context
    const thread = await threadWith(context, handoff)
    expect(await thread.findByRole("button", { name: "Celebrate, 2 reactions" })).toBeVisible()
    await userEvent.click(thread.getByRole("button", { name: /^More for Grace Hopper’s comment/ }))
    const more = await screen.findByRole("menuitem", { name: "Remove reactions" })
    const start = more.getBoundingClientRect()
    await userEvent.pointer({ target: more, coords: { clientX: start.x + 20, clientY: start.y + 10 } })
    const celebrate = await screen.findByRole("menuitem", { name: "Celebrate (2)" })
    // The menu it's in stays open while the mouse crosses the edge between the two.
    const menu = celebrate.closest("[role=menu]")!
    const { left, right, top } = menu.getBoundingClientRect()
    const edge = left > start.left ? left : right
    await userEvent.pointer({ target: menu, coords: { clientX: edge, clientY: top + 4 } })
    await userEvent.click(celebrate)
    const question = within(await screen.findByRole("dialog", { name: "Remove all celebrate reactions?" }))
    await userEvent.click(question.getByRole("button", { name: "Remove reactions" }))

    await waitFor(() => expect(thread.queryByRole("button", { name: /^Celebrate/ })).toBeNull())
    expect(await screen.findByText("2 reactions removed")).toBeInTheDocument()
  }
}
