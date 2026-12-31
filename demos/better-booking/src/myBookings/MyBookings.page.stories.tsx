import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Guest's bookings",
  ...page,
  args: {
    who: "robin",
    open: async (studio) => {
      const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 4 })
      await studio.bookLesson(id, "Robin Vale", "2027-01-05T09:45", {}, "robin")
      await studio.bookLesson(id, "Robin Vale", "2027-01-14T14:15", { recurrenceCount: 2 }, "robin")
      await studio.goTo("2027-01-06T09:00")
      return "/book/hollis-street/bookings"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const ComingUpAndOver: Story = {}

export const NothingBookedInThisBrowser: Story = {
  args: { who: null },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText(/^Nothing booked in this browser yet/)).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "See what to book" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Pick what to book" })).toBeVisible()
  }
}
