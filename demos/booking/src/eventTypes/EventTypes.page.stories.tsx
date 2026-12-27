import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Event types",
  ...page,
  args: {
    who: "ada",
    open: async (studio) => {
      await fillWeek(studio)
      return "/event-types"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const LessonsAndClasses: Story = {}

export const OnASmallLaptop: Story = { globals: { viewport: { value: "smallLaptop" } } }

export const NothingToBookYet: Story = { args: { open: () => "/event-types" } }

export const SomeoneElsesToLookAt: Story = { args: { who: "omar" } }

export const ArchivesAndRestores: Story = {
  play: async ({ canvas, userEvent }) => {
    ;(await canvas.findByRole("button", { name: "More for Audition" })).focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive" }))
    const question = await screen.findByRole("alertdialog", { name: "Archive Audition?" })
    await userEvent.click(within(question).getByRole("button", { name: "Archive" }))
    const archived = await canvas.findByRole("table", { name: "Archived" })
    await expect(within(archived).getByText("Audition")).toBeVisible()

    await userEvent.click(canvas.getByRole("button", { name: /^Restore/ }))
    await waitFor(() => expect(canvas.queryByRole("table", { name: "Archived" })).not.toBeInTheDocument())
    await expect(canvas.getByRole("switch", { name: "Audition is on your booking page" })).toBeVisible()
  }
}
