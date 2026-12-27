import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Class form",
  ...page,
  args: { who: "grace", open: () => "/classes/new" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NewClass: Story = {}

export const AClassToChange: Story = {
  args: { open: async (studio) => `/classes/${(await fillWeek(studio)).seriesId}/edit` }
}

export const ShowsTheDatesARuleGives: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Name"), "Choir")
    await userEvent.click(canvas.getByRole("button", { name: "Create class" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Choir" })).toBeVisible()
    await expect(await canvas.findByRole("table", { name: "Dates of Choir" })).toBeVisible()
    await expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  }
}
