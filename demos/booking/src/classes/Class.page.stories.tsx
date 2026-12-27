import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillStudio, fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Class",
  ...page,
  args: {
    who: "grace",
    open: async (studio) => {
      const { seriesId } = await fillWeek(studio)
      await studio.addFile(seriesId, "Chords.pdf")
      return `/classes/${seriesId}`
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const FullWithAWaitlist: Story = {}

export const NobodyOnADate: Story = {
  args: {
    open: async (studio) => {
      const { seriesId, dates } = await fillWeek(studio)
      return `/classes/${seriesId}?date=${dates[2]}`
    }
  }
}

export const ACancelledDate: Story = {
  args: {
    open: async (studio) => {
      const { seriesId, dates } = await fillWeek(studio)
      await studio.scheduling.cancelEvent({ eventId: dates[1]!, reason: "The building is closed" }, studio.as("grace"))
      return `/classes/${seriesId}?date=${dates[1]}`
    }
  }
}

export const ToSomeoneWhoDoesNotHostIt: Story = { args: { who: "omar" } }

export const GivesASeatFromTheWaitlist: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Give a seat to Sam Okafor" }))
    await expect(await canvas.findByText("Nobody is waiting.")).toBeVisible()
    const dates = canvas.getByRole("table", { name: "Dates of Beginner guitar" })
    await waitFor(() => expect(within(dates).getByText(/3 of 2/)).toBeVisible())
  }
}

export const MovesADate: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = await canvas.findByRole("button", { name: "Move date" })
    await userEvent.click(button)
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 5" })
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())

    await userEvent.click(button)
    const again = within(await screen.findByRole("dialog", { name: "Move Tuesday, January 5" }))
    await userEvent.click(again.getByRole("button", { name: /January 7/ }))
    await userEvent.click(again.getByRole("button", { name: "Move date" }))
    await expect(await canvas.findByRole("heading", { name: "Thursday, January 7" })).toBeVisible()
  }
}

export const InTheStudiosRooms: Story = {
  args: { open: async (studio) => `/classes/${(await fillStudio(studio))("music-theory")}` }
}

export const ChangesTheRoomOfADate: Story = {
  args: InTheStudiosRooms.args!,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Change room" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Change the room" }))
    await userEvent.click(await dialog.findByRole("radio", { name: "Hall" }))
    await expect(await dialog.findByText("Free")).toBeVisible()
    await expect(dialog.getByRole("button", { name: "Change to the Hall" })).toBeEnabled()
  }
}
