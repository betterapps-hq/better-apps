import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillStudio, fillWeek } from "../../test/samples"
import { guestCalled } from "../../test/studio"

const meta = {
  title: "Pages/Booking site",
  ...page,
  args: {
    who: null,
    open: async (studio) => {
      await fillWeek(studio)
      return "/book/hollis-street"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const LessonsAndAClass: Story = {}

export const InTwoBuildings: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/book/hollis-street"
    }
  }
}

export const OnlyWhatsInOneBuilding: Story = {
  ...InTwoBuildings,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: /^The Annex/ }))
    await expect(await canvas.findByRole("heading", { name: "At The Annex" })).toBeVisible()
    await expect(canvas.queryByRole("heading", { name: "Piano lesson" })).not.toBeInTheDocument()
    await expect(canvas.getByRole("heading", { name: "Trial lesson" })).toBeVisible()
  }
}

export const NothingToBook: Story = { args: { open: () => "/book/hollis-street" } }

export const WholeClassesAndTheirSeats: Story = {
  args: {
    open: async (studio) => {
      const whole = { bookedAsWhole: true, capacity: 1 }
      const { seriesId } = await studio.addClass({ ...whole, title: "Choir" })
      await studio.addClass({ ...whole, title: "Flute", location: "Studio 2", isLocationPublic: true })
      await studio.addClass({
        ...whole,
        title: "Harp",
        capacity: null,
        waitlist: null,
        timeZone: "America/New_York",
        description: "Online, for anyone who has played for a year or more. Bring the piece you’re working on."
      })
      await studio.scheduling.book({ seriesId, ...guestCalled("Kofi Mensah") }, studio.as(null))
      return "/book/hollis-street"
    }
  }
}

export const NothingAtAnAddress: Story = { args: { open: () => "/book/hollis-street/harp-lesson" } }

export const LeadsToALesson: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Pick a time Piano lesson" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Piano lesson" })).toBeVisible()
    await expect(await canvas.findByRole("list", { name: "Free times, Monday, January 4" })).toBeVisible()
  }
}
