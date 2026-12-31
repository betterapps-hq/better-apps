import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../../.storybook/network"
import { addSamplePages } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { openDay } from "../../test/openDay"
import { emails } from "../../test/site"
import { network } from "../../test/workers/sockets"
import { InviteButton } from "./InviteButton"

const meta = {
  title: "Invite/Invite",
  component: InviteButton,
  ...section,
  parameters: inSpace({ who: "ada" })
} satisfies Meta<typeof InviteButton>

export default meta
type Story = StoryObj<typeof meta>
type Play = Parameters<NonNullable<Story["play"]>>[0]

/** Opens it, and waits for its link. */
async function openInvite({ canvas, userEvent }: Pick<Play, "canvas" | "userEvent">) {
  await userEvent.click(await canvas.findByRole("button", { name: "Invite" }))
  const dialog = await screen.findByRole("dialog", { name: "Invite people to Open day" })
  await within(dialog).findByRole("region", { name: "Link" })
  return within(dialog)
}

export const ForWhoeverStartedTheSpace: Story = {
  play: async (context) => {
    const dialog = await openInvite(context)
    await waitFor(() => expect(dialog.getAllByRole("button", { name: /^What \w+ can do/ })).toHaveLength(4))
  }
}

export const ForSomeoneWhoWrites: Story = {
  parameters: inSpace({ who: "grace", prepare: () => addSamplePages("open-day-order") }),
  play: async (context) => {
    const dialog = await openInvite(context)
    expect(dialog.queryByRole("button", { name: /^What Alan can do/ })).toBeNull()
  }
}

export const LinkDidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/short-links", { status: 503 }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Invite" }))
    expect(await screen.findByText("The link didn’t load. Close this and try again.")).toBeVisible()
  }
}

export const ClosesWithEscape: Story = {
  play: async (context) => {
    await openInvite(context)

    await context.userEvent.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(context.canvas.getByRole("button", { name: "Invite" })).toHaveFocus())
  }
}

export const CopiesTheLinkForReaders: Story = {
  play: async (context) => {
    const dialog = await openInvite(context)
    await context.userEvent.click(await dialog.findByRole("combobox", { name: "What people with this link can do" }))
    await context.userEvent.click(await screen.findByRole("option", { name: "Can view" }))

    await context.userEvent.click(await dialog.findByRole("button", { name: "Copy link" }))

    expect(await screen.findByText("Link copied")).toBeVisible()
    expect(await navigator.clipboard.readText()).toBe(openDay.links.viewer)
  }
}

export const EmailsTheLinkAgainAfterALostConnection: Story = {
  play: async (context) => {
    const dialog = await openInvite(context)
    const field = await dialog.findByRole("textbox", { name: "Email address" })
    network.pullTheCable()
    await context.userEvent.type(field, "mary@example.com{Enter}")
    expect(await dialog.findByRole("alert")).toHaveTextContent("Check your connection and try again.")
    expect(field).toHaveValue("mary@example.com")

    network.putTheCableBack()
    await context.userEvent.click(await dialog.findByRole("button", { name: "Send link" }))

    expect(await screen.findByText("Link sent to mary@example.com")).toBeVisible()
    await waitFor(() => expect(field).toHaveValue(""))
    expect(emails.messages.map(({ to }) => to)).toEqual([[{ email: "mary@example.com" }]])
  }
}

export const KeepsTheLinkWhenAChangeFails: Story = {
  play: async (context) => {
    const dialog = await openInvite(context)
    const guests = await dialog.findByRole("switch", { name: "People can join without an account" })
    expect(guests).toBeChecked()
    api.patch("*/api/apps/short-links/:linkId", { status: 503 })
    await context.userEvent.click(guests)
    expect(await screen.findByText("The link didn’t change. Check your connection and try again.")).toBeVisible()
    await waitFor(() => expect(guests).toBeChecked())

    api.reset()
    await context.userEvent.click(guests)

    await waitFor(() => expect(guests).not.toBeChecked())
    await waitFor(() => expect(screen.queryByText(/^The link didn’t change/)).toBeNull())
  }
}

export const RemovesSomeone: Story = {
  play: async (context) => {
    const { userEvent } = context
    const dialog = await openInvite(context)
    const people = within(await dialog.findByRole("list", { name: "People" }))
    const askToRemove = async () => {
      await userEvent.click(await people.findByRole("button", { name: "What Alan can do: Can comment" }))
      await userEvent.click(await screen.findByRole("menuitem", { name: "Remove from space" }))
      return screen.findByRole("alertdialog", { name: "Remove Alan?" })
    }
    await askToRemove()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await people.findByText("Alan Turing")).toBeVisible()

    const question = await askToRemove()
    await userEvent.click(await within(question).findByRole("button", { name: "Remove Alan" }))

    await waitFor(() => expect(people.queryByText("Alan Turing")).toBeNull())
    expect(await screen.findByText("Alan removed")).toBeVisible()
  }
}

export const LetsSomeoneWrite: Story = {
  play: async (context) => {
    const { userEvent } = context
    const dialog = await openInvite(context)
    await userEvent.click(await dialog.findByRole("button", { name: "What Katherine can do: Can view" }))

    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Can write" }))

    expect(await dialog.findByRole("button", { name: "What Katherine can do: Can write" })).toBeVisible()
  }
}
