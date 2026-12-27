import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../../.storybook/network"
import { page, type PageArgs } from "../../.storybook/page"
import { fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Bookings",
  ...page,
  args: {
    who: "ada",
    open: async (studio) => {
      await fillWeek(studio)
      return "/bookings"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const Upcoming: Story = {}

export const OnASmallLaptop: Story = { globals: { viewport: { value: "smallLaptop" } } }

export const NothingBooked: Story = { args: { open: () => "/bookings" } }

export const OneBookingOpen: Story = {
  args: { open: async (studio) => `/bookings?booking=${(await fillWeek(studio)).bookingId}` }
}

export const ConfirmsARequest: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("tab", { name: /To confirm/ }))
    await userEvent.click(await canvas.findByRole("button", { name: "Confirm Ines Duarte" }))
    await expect(await canvas.findByText("No requests waiting for you.")).toBeVisible()
  }
}

export const AsksBeforeItCancels: Story = {
  play: async ({ canvas, userEvent }) => {
    const more = await canvas.findByRole("button", { name: "More for Kofi Mensah" })
    await userEvent.click(more)
    await userEvent.click(await screen.findByRole("menuitem", { name: "Cancel booking" }))
    const question = await screen.findByRole("alertdialog")
    await waitFor(() => expect(question).toContainElement(document.activeElement as HTMLElement))
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(question).not.toBeInTheDocument())
    await waitFor(() => expect(more).toHaveFocus())
    await expect(canvas.getByRole("link", { name: "Kofi Mensah" })).toBeVisible()
  }
}

export const BooksForSomeoneOnThePhone: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "New booking" }))
    const dialog = within(await screen.findByRole("dialog"))
    await userEvent.click(await dialog.findByRole("combobox", { name: "Event type" }))
    await userEvent.click(await screen.findByRole("option", { name: "Piano lesson" }))
    await userEvent.click(await dialog.findByRole("button", { name: "9:45 AM" }))
    await userEvent.type(dialog.getByLabelText("Name"), "Noor Khan")
    await userEvent.type(dialog.getByLabelText("Email"), "noor@example.com")
    await userEvent.click(dialog.getByRole("button", { name: "Book Mon, Jan 4, 9:45 AM" }))
    await expect(await canvas.findByRole("link", { name: "Noor Khan" })).toBeVisible()
  }
}

export const LoadsOnAnotherTry: Story = {
  args: {
    open: async (studio) => {
      await fillWeek(studio)
      const message = "The calendar is down."
      api.get("/api/apps/scheduling/bookings", { status: 500, data: { error: { code: "INTERNAL", message } } })
      return "/bookings"
    }
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByRole("alert")).toHaveTextContent("The calendar is down.")
    api.reset()
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }))
    await expect(await canvas.findByRole("link", { name: "Kofi Mensah" })).toBeVisible()
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument()
  }
}
