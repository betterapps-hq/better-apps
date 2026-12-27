import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { OfInvoice, section, seenBy } from "../.storybook/section"
import { bookkeeping, signInTo } from "../test/organizations"
import { answerApproval, approve, askForApproval } from "../test/steps"
import { ApprovalPanel } from "./invoice-approval"

interface PanelProps {
  isSending: boolean
  onSend(): Promise<void>
}

/** Where the approval of an open draft stands. */
const Panel = (props: PanelProps) => (
  <OfInvoice>{(invoice) => <ApprovalPanel invoice={invoice} {...props} />}</OfInvoice>
)

const meta = {
  title: "Invoice/Approval",
  component: Panel,
  ...section,
  parameters: seenBy({ who: "ada", on: "/invoices/inv-1014" }),
  args: { isSending: false, onSend: fn<() => Promise<void>>().mockResolvedValue() }
} satisfies Meta<typeof Panel>

export default meta
type Story = StoryObj<typeof meta>

export const NobodyAskedYet: Story = { parameters: seenBy({ who: "alan", on: "/invoices/inv-1013" }) }

export const WaitingForSomeoneElse: Story = {
  parameters: seenBy({
    who: "alan",
    on: "/invoices/inv-1013",
    before: async () => askForApproval("alan", "inv-1013")
  })
}

export const WaitingForYou: Story = {}

export const AskedYouForChanges: Story = { parameters: seenBy({ who: "alan", on: "/invoices/inv-1005" }) }

export const Rejected: Story = {
  parameters: seenBy({
    who: "alan",
    on: "/invoices/inv-1014",
    before: async () => answerApproval("ada", "inv-1014", "reject", "We lost the bid")
  })
}

export const OnlyYouCanApprove: Story = {
  parameters: seenBy({ who: async () => signInTo(bookkeeping, "grace"), on: "/invoices/bookkeeping-1004" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Approve" }))
    expect(await canvas.findByRole("heading", { name: "Approved, ready to send" })).toBeVisible()
  }
}

export const Approved: Story = {
  parameters: seenBy({ who: "alan", on: "/invoices/inv-1013", before: async () => approve("inv-1013") }),
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Mark as sent" }))
    expect(args.onSend).toHaveBeenCalledTimes(1)
  }
}

export const BeingSent: Story = {
  parameters: seenBy({ who: "alan", on: "/invoices/inv-1013", before: async () => approve("inv-1013") }),
  args: { isSending: true }
}

export const Approves: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Approve" }))

    const heading = await canvas.findByRole("heading", { name: "Approved, ready to send" })
    // The button that had the focus is gone.
    await waitFor(() => expect(heading).toHaveFocus())
    expect(await screen.findByText("INV-1014 approved")).toBeInTheDocument()
  }
}

export const AsksForChanges: Story = {
  play: async ({ canvas, userEvent }) => {
    const ask = await canvas.findByRole("button", { name: "Ask for changes" })
    await userEvent.click(ask)
    await screen.findByRole("dialog", { name: "Ask Alan Turing for changes" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(ask).toHaveFocus())

    await userEvent.keyboard("{Enter}")
    const form = within(await screen.findByRole("dialog"))
    const reason = form.getByRole("textbox", { name: "What needs to change?" })
    await userEvent.click(form.getByRole("button", { name: "Ask for changes" }))
    expect(await form.findByText("Say what needs to change.")).toBeInTheDocument()
    await waitFor(() => expect(reason).toHaveFocus())
    await userEvent.keyboard("Bill the boards at the quoted rate")
    await userEvent.click(form.getByRole("button", { name: "Ask for changes" }))

    const heading = await canvas.findByRole("heading", { name: "Waiting for Alan Turing to make changes" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(await canvas.findByText(/Bill the boards at the quoted rate/)).toBeVisible()
  }
}

export const RejectsAfterAFailure: Story = {
  play: async ({ canvas, userEvent }) => {
    api.put("*/api/apps/workflows/steps/:stepId/responses/me", { status: 503 })
    await userEvent.click(await canvas.findByRole("button", { name: "Reject" }))
    const form = within(await screen.findByRole("dialog", { name: "Reject INV-1014" }))
    const reason = form.getByRole("textbox", { name: "Why are you rejecting it?" })
    await userEvent.type(reason, "We lost the bid")
    await userEvent.click(form.getByRole("button", { name: "Reject" }))
    expect(await form.findByRole("alert")).toBeInTheDocument()
    expect(reason).toHaveValue("We lost the bid")

    api.reset()
    await userEvent.click(form.getByRole("button", { name: "Reject" }))
    const heading = await canvas.findByRole("heading", { name: "Rejected by you" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // The button that opened the dialog is gone.
    await waitFor(() => expect(heading).toHaveFocus())
  }
}
