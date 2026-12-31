import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { api } from "../../.storybook/network"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillStudio, fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Book a time",
  ...page,
  args: {
    who: null,
    open: async (studio) => {
      await fillWeek(studio)
      return "/book/hollis-street/piano-lesson"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const FreeTimes: Story = {}

export const InOneOfTheRooms: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/book/hollis-street/piano-lesson"
    }
  }
}

export const DetailsOfWhoBooks: Story = {
  args: {
    open: async (studio) => {
      await studio.addLesson({ metadata: { canAddFiles: true } })
      return "/book/hollis-street/piano-lesson?time=2027-01-04T09:45:00.000Z&details=true"
    }
  }
}

export const NoFreeTimes: Story = {
  args: {
    open: async (studio) => {
      const { schedules } = await studio.scheduling.listSchedules({ userId: "ada" }, studio.as("ada"))
      await studio.scheduling.updateSchedule({ scheduleId: schedules[0]!.id, hours: {} }, studio.as("ada"))
      await studio.addLesson()
      return "/book/hollis-street/piano-lesson"
    }
  }
}

export const BooksWithTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    ;(await canvas.findByRole("button", { name: "9:45 AM" })).focus()
    await userEvent.keyboard("{Enter}")
    canvas.getByRole("button", { name: "Continue" }).focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.type(await canvas.findByLabelText(labelled("Name")), "Noor Khan")
    await userEvent.type(canvas.getByLabelText(labelled("Email")), "noor@example.com{Enter}")
    await expect(await canvas.findByRole("heading", { name: "Monday, January 4, 9:45 to 10:30 AM" })).toBeVisible()
  }
}

export const FindsATimeWhereTheGuestIs: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole("button", { name: "9:45 AM" })
    await userEvent.click(canvas.getByLabelText("Time zone"))
    await userEvent.type(await screen.findByLabelText("Search time zones"), "new york")
    await userEvent.click(await screen.findByRole("option", { name: "America/New York" }))
    await expect(await canvas.findByRole("button", { name: "4:45 AM" })).toBeVisible()
    await waitFor(() => expect(canvas.queryByRole("button", { name: "3:45 PM" })).not.toBeInTheDocument())
  }
}

export const KeepsTheDetailsWhenItIsRefused: Story = {
  args: {
    open: async (studio) => {
      await studio.addLesson()
      const message = "The calendar is down."
      api.post("/api/apps/scheduling/bookings", { status: 500, data: { error: { code: "INTERNAL", message } } })
      return "/book/hollis-street/piano-lesson?time=2027-01-04T09:45:00.000Z&details=true"
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(labelled("Name")), "Noor Khan")
    await userEvent.type(canvas.getByLabelText(labelled("Email")), "noor@example.com")
    await userEvent.click(canvas.getByRole("button", { name: "Book this time" }))
    await expect(await canvas.findByRole("alert")).toHaveTextContent("The calendar is down.")
    await expect(canvas.getByLabelText(labelled("Email"))).toHaveValue("noor@example.com")

    api.reset()
    await userEvent.click(canvas.getByRole("button", { name: "Book this time" }))
    await expect(await canvas.findByRole("heading", { name: /^Monday, January 4/ })).toBeVisible()
  }
}
