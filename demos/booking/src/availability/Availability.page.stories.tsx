import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { takeTimeOff } from "../../test/samples"

const meta = {
  title: "Pages/Availability",
  ...page,
  args: { who: "ada", open: () => "/availability" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const WithTimeOff: Story = {
  args: {
    open: async (studio) => {
      await takeTimeOff(studio)
      return "/availability"
    }
  }
}

export const NoChangesComingUp: Story = {}

export const SomeoneElsesToLookAt: Story = { args: { who: "omar", open: () => "/availability?person=ada" } }

export const OpensADayAndTakesOneOff: Story = {
  play: async ({ canvas, userEvent }) => {
    const saturday = await canvas.findByRole("switch", { name: "Saturday is available" })
    saturday.focus()
    await userEvent.keyboard(" ")
    await expect(saturday).toBeChecked()
    await expect(canvas.getByRole("combobox", { name: "Saturday, from" })).toBeVisible()

    await userEvent.click(canvas.getByRole("button", { name: "Add" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Add time off or a change" }))
    await userEvent.click(dialog.getByRole("button", { name: /January 14/ }))
    await userEvent.type(dialog.getByLabelText("Note"), "Concert")
    await userEvent.click(dialog.getByRole("button", { name: "Add" }))
    await expect(await canvas.findByText("Off, Concert")).toBeVisible()

    await userEvent.click(canvas.getByRole("button", { name: "Save changes" }))
    await expect(await screen.findByText("Changes saved")).toBeInTheDocument()
  }
}
