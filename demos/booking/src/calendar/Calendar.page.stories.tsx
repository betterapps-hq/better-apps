import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillStudio, fillWeek } from "../../test/samples"

const meta = { title: "Pages/Calendar", ...page, args: { who: "ada", open: () => "/" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

const open: PageArgs["open"] = async (studio) => {
  await fillWeek(studio)
  return "/"
}

export const AFullWeek: Story = { args: { open } }

export const NothingBooked: Story = {}

export const OpensABooking: Story = {
  args: { open },
  play: async ({ canvas, userEvent }) => {
    const lesson = await canvas.findByRole("link", { name: /Robin Vale/ })
    lesson.focus()
    await userEvent.keyboard("{Enter}")
    const sheet = await screen.findByRole("dialog", { name: /Robin Vale/ })
    await screen.findByText("robin@example.com")
    await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement))
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(sheet).not.toBeInTheDocument())
    await waitFor(() => expect(canvas.getByRole("link", { name: /Robin Vale/ })).toHaveFocus())
  }
}

export const ByRoom: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/?view=rooms"
    }
  }
}

/** Half-term, when both buildings are closed. */
export const RoomsOnAClosedDay: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/?view=rooms&day=2027-02-16"
    }
  },
  play: async ({ canvas }) => {
    // The building's own line says it, or the one that stands in for that on a phone.
    const words = await canvas.findAllByText("Closed, half-term")
    await expect(words.some(({ offsetHeight }) => offsetHeight > 1)).toBe(true)
  }
}

export const TheRoomsOfOneBuilding: Story = {
  args: {
    open: async (studio) => {
      const idOf = await fillStudio(studio)
      return `/?view=rooms&location=${idOf("the-annex")}`
    }
  }
}
