import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { bookPiano, fillStudio } from "../../test/samples"
import { at, guestCalled, signUp } from "../../test/studio"

const meta = {
  title: "Pages/A guest's booking",
  ...page,
  args: { who: "robin", open: async (studio) => (await bookPiano(studio)).address }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const ALesson: Story = {}

export const SixWeeksWithOneCancelled: Story = {
  args: {
    open: async (studio) => {
      const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
      const { booking, events } = await studio.bookLesson(
        id,
        "Robin Vale",
        "2027-01-11T09:45",
        { recurrenceCount: 6 },
        "robin"
      )
      await studio.scheduling.cancelBookingEvent({ bookingId: booking.id, eventId: events[2]!.id }, studio.as("robin"))
      await studio.goTo("2027-01-19T09:00")
      return `/book/hollis-street/bookings/${booking.id}`
    }
  }
}

/** Robin takes the whole course, which is in another building on one of its dates. */
export const ACourseInTwoBuildings: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      const { series } = await studio.scheduling.listSeries({ orgId: studio.orgId, metadata: { slug: "music-theory" } })
      const { booking } = await studio.scheduling.book(
        { seriesId: series[0]!.id, ...guestCalled("Robin Vale") },
        studio.as("robin")
      )
      return `/book/hollis-street/bookings/${booking.id}`
    }
  }
}

export const OpensTheDateInTheOtherBuilding: Story = {
  ...ACourseInTwoBuildings,
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByRole("heading", { name: /^Monday, January 18/ })).toBeVisible()
    await expect(canvas.getByText("In the Studio at Hollis Street.")).toBeVisible()
    await userEvent.click(canvas.getByRole("link", { name: "Mon, Feb 8" }))
    await expect(await canvas.findByRole("heading", { name: /^Monday, February 8/ })).toBeVisible()
    await expect(canvas.getByText("New room for this date")).toBeVisible()
    await expect(canvas.getByText("In the Hall at The Annex, not the Studio. Same time as always.")).toBeVisible()
    await expect(canvas.getByText("4 Mill Lane, London N1 6BD")).toBeVisible()
  }
}

export const WaitingForTheHost: Story = {
  args: { open: async (studio) => (await bookPiano(studio, { requiresConfirmation: true })).address }
}

export const ToSomeoneWithoutTheLink: Story = { args: { who: null } }

export const TakesTheTimeItsHostAsksFor: Story = {
  args: {
    open: async (studio) => {
      const { bookingId, eventId, address } = await bookPiano(studio)
      await studio.scheduling.requestReschedule(
        {
          bookingId,
          eventId,
          answer: "maybe",
          comment: "I’m at a rehearsal.",
          proposedTime: { startTime: at("2027-01-12T14:15") }
        },
        studio.as("ada")
      )
      return address
    }
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Ada would like to move Mon, Jan 11")).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "Move to Tue, Jan 12, 2:15 PM" }))
    await expect(await canvas.findByRole("heading", { name: "Tuesday, January 12, 2:15 to 3:00 PM" })).toBeVisible()
    await waitFor(() => expect(canvas.queryByText("Ada would like to move Mon, Jan 11")).not.toBeInTheDocument())
  }
}

export const TakesASeatThatOpenedUp: Story = {
  args: {
    open: async (studio) => {
      const { dates } = await studio.addClass({ capacity: 1 })
      const [kofi] = await signUp(studio, dates[0]!, "Kofi Mensah")
      const { booking } = await studio.scheduling.book(
        { eventId: dates[0]!, ...guestCalled("Robin Vale"), waitlist: true },
        studio.as("robin")
      )
      await studio.scheduling.cancelBooking({ bookingId: kofi!.bookingId }, studio.as("grace"))
      return `/book/hollis-street/bookings/${booking.id}`
    }
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText("Take it by 9:00 AM, or it goes to the next person.")).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "Take the seat" }))
    const date = canvas.getByRole("region", { name: /^Tuesday, January 12/ })
    await waitFor(() => expect(within(date).getByText("Booked")).toBeVisible())
  }
}

export const MovesALesson: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = await canvas.findByRole("button", { name: "Move Mon, Jan 11" })
    await userEvent.click(button)
    const dialog = await screen.findByRole("dialog", { name: "Move Monday, January 11" })
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement))
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())

    await userEvent.click(button)
    await userEvent.click(await screen.findByRole("button", { name: "11:15 AM" }))
    await userEvent.click(screen.getByRole("button", { name: "Move to Mon, Jan 11, 11:15 AM" }))
    await expect(await canvas.findByRole("heading", { name: "Monday, January 11, 11:15 AM to 12:00 PM" })).toBeVisible()
  }
}
