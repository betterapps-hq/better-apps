import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { section, seenBy } from "../.storybook/section"
import { shareInvoice } from "../test/steps"
import { call, Visitor } from "../test/visitor"
import { ShareInvoice } from "./invoice-share"

const seenByAlan = (before?: () => Promise<unknown>) => seenBy({ who: "alan", on: "/invoices/inv-1013", before })

const meta = {
  title: "Invoice/Share",
  component: ShareInvoice,
  ...section,
  parameters: seenByAlan(),
  args: { invoiceId: "inv-1013", number: "INV-1013" }
} satisfies Meta<typeof ShareInvoice>

export default meta
type Story = StoryObj<typeof meta>
type Play = Parameters<NonNullable<Story["play"]>>[0]

async function openDialog({ canvas, userEvent }: Pick<Play, "canvas" | "userEvent">) {
  await userEvent.click(await canvas.findByRole("button", { name: "Share" }))
  return within(await screen.findByRole("dialog", { name: "Share INV-1013" }))
}

/** A link of each kind: one that's only for the organization, one that lets people comment, and one that's off. */
async function threeLinks() {
  const off = await shareInvoice("inv-1013", "view", "alan")
  await call("alan", `PATCH /short-links/${off.id}`, { enabled: false })
  await shareInvoice("inv-1013", "organization", "alan")
  const { address } = await shareInvoice("inv-1013", "comment", "alan")
  const headers = { referer: "https://news.example/today" }
  await new Visitor().send(address, { cf: { country: "DE" }, headers })
  await new Visitor().send(address, { cf: { country: "DE" } })
  await new Visitor().send(address, { cf: { country: "JP" } })
}

export const NoLinksYet: Story = {
  play: async (context) => {
    const dialog = await openDialog(context)
    expect(await dialog.findByText("You haven’t made a link to this invoice yet.")).toBeInTheDocument()

    await context.userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(context.canvas.getByRole("button", { name: "Share" })).toHaveFocus())
    await openDialog(context)
  }
}

export const OpenedInTwoCountries: Story = {
  parameters: seenByAlan(threeLinks),
  play: async (context) => {
    const dialog = await openDialog(context)
    expect(await dialog.findByText("Opened 3 times.")).toBeInTheDocument()
    expect(dialog.getByText("Germany").closest("li")).toHaveTextContent("2 opens")
    expect(dialog.getByText("Off, so it doesn’t open. Not opened yet.")).toBeInTheDocument()
  }
}

export const LinksDidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/short-links", { status: 503 }),
  play: async (context) => {
    const dialog = await openDialog(context)
    expect(await dialog.findByText(/^Links couldn’t load\./)).toBeInTheDocument()
  }
}

export const MakesALinkToCommentOn: Story = {
  play: async (context) => {
    const { userEvent } = context
    const dialog = await openDialog(context)
    await userEvent.click(dialog.getByRole("switch", { name: "Anyone with the link can comment" }))
    expect(dialog.getByRole("switch", { name: "Anyone with the link can view" })).toBeChecked()
    await userEvent.click(dialog.getByRole("button", { name: "Create link" }))

    expect(await dialog.findByText("Anyone with the link can view and comment. Not opened yet.")).toBeInTheDocument()
    const links = within(dialog.getByRole("region", { name: "Links to this invoice" }))
    expect(links.getByText(/^btap\.app\//)).toBeInTheDocument()
  }
}

export const TurnsALinkOffAndDeletesIt: Story = {
  parameters: seenByAlan(async () => shareInvoice("inv-1013", "view", "alan")),
  play: async (context) => {
    const { userEvent } = context
    const dialog = await openDialog(context)
    await userEvent.click(await dialog.findByRole("switch", { name: /^Link btap\.app/ }))
    expect(await dialog.findByText("Off, so it doesn’t open. Not opened yet.")).toBeInTheDocument()

    await userEvent.click(dialog.getByRole("button", { name: /^Delete btap\.app/ }))
    const question = within(await screen.findByRole("dialog", { name: "Delete this link?" }))
    await userEvent.click(question.getByRole("button", { name: "Delete link" }))
    expect(await dialog.findByText("You haven’t made a link to this invoice yet.")).toBeInTheDocument()
  }
}
