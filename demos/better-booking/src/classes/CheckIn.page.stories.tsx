import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Check in",
  ...page,
  args: {
    who: "grace",
    open: async (studio) => {
      const { seriesId, dates } = await fillWeek(studio)
      await studio.goTo("2027-01-05T18:05")
      return `/classes/${seriesId}/check-in/${dates[0]}`
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const TwoToCheckIn: Story = {}

export const NobodySignedUp: Story = {
  args: {
    open: async (studio) => {
      const { seriesId, dates } = await studio.addClass()
      await studio.goTo("2027-01-12T18:05")
      return `/classes/${seriesId}/check-in/${dates[0]}`
    }
  }
}

export const MarksWhoIsHereAndAddsAWalkIn: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("checkbox", { name: "Kofi Mensah is here" }))
    await expect(await canvas.findByText(/1 of 2 are here/)).toBeVisible()

    await userEvent.click(canvas.getByRole("button", { name: "Add someone" }))
    const name = await screen.findByLabelText(labelled("Name"))
    await waitFor(() => expect(name).toHaveFocus())
    await userEvent.type(name, "Ines Duarte{Enter}")
    await expect(await canvas.findByText(/2 of 3 are here/)).toBeVisible()
    await expect(canvas.getByRole("checkbox", { name: "Ines Duarte is here" })).toBeChecked()
  }
}
