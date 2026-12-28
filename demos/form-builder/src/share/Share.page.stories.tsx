import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { ofForm, onLaptop, onPhone, onTablet, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Share",
  ...page,
  args: { who: "Alex", address: ofForm("whats-broken", "share") }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const OnATablet: Story = { globals: onTablet }

export const OnASmallLaptop: Story = { globals: onLaptop }

export const InTheDark: Story = { globals: { theme: "dark" } }

export const JustPublished: Story = { args: { address: ofForm("volunteer", "share?isNew=true") } }

export const NothingToShareYet: Story = { args: { address: ofForm("borrow-a-tool", "share") } }

export const MakesALink: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "New link" }))
    const dialog = within(await screen.findByRole("dialog"))
    await userEvent.type(dialog.getByLabelText(/^Where will you share it\?/), "Corner shop")
    await expect(await dialog.findByText("Nobody else has this one.")).toBeVisible()
    await userEvent.click(dialog.getByRole("button", { name: "Make the link" }))
    await expect(await canvas.findByRole("button", { name: "Show the poster for “Corner shop”" })).toBeVisible()
  }
}

export const OpensALinkOnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    const [link] = await canvas.findAllByRole("button", { name: /^Library poster/ })
    await userEvent.click(link!)
    await expect(await screen.findByRole("dialog")).toBeVisible()
  }
}

export const AsksBeforeItCloses: Story = {
  play: async ({ canvas, userEvent }) => {
    const taking = await canvas.findByRole("switch", { name: "Taking answers" })
    await userEvent.click(taking)
    await userEvent.click(await screen.findByRole("button", { name: "Keep it open" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await expect(taking).toBeChecked()
  }
}
