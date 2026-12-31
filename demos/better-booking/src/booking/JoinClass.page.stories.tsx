import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillStudio, fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Join a class",
  ...page,
  args: {
    who: null,
    open: async (studio) => {
      await fillWeek(studio)
      return "/book/hollis-street/beginner-guitar"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const AnyDate: Story = {}

export const TheWholeClass: Story = {
  args: {
    open: async (studio) => {
      await studio.addClass({ bookedAsWhole: true, description: "Four weeks, from first chords to a song." })
      return "/book/hollis-street/beginner-guitar"
    }
  }
}

/** One of its dates is in another building. */
export const InTwoBuildings: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/book/hollis-street/music-theory"
    }
  }
}

export const SignUpHasClosed: Story = {
  args: {
    open: async (studio) => {
      const { seriesId } = await studio.addClass({ bookedAsWhole: true })
      await studio.scheduling.updateSeries({ seriesId, closesAt: new Date() }, studio.as("grace"))
      return "/book/hollis-street/beginner-guitar"
    }
  }
}

export const JoinsTheWaitlistOfAFullDate: Story = {
  play: async ({ canvas, userEvent }) => {
    const full = await canvas.findByRole("radio", { name: /Jan 5/ })
    await userEvent.click(full)
    await expect(full).toBeChecked()
    await userEvent.type(canvas.getByLabelText(labelled("Name")), "Noor Khan")
    await userEvent.type(canvas.getByLabelText(labelled("Email")), "noor@example.com")
    await userEvent.click(canvas.getByRole("button", { name: "Join the waitlist for Tue, Jan 5" }))
    await expect(await canvas.findByText("You’re on the waitlist")).toBeVisible()
  }
}

export const PicksADateWithTheArrowKeys: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: /Jan 12/ }))
    await userEvent.keyboard("{ArrowDown}")
    const next = canvas.getByRole("radio", { name: /Jan 19/ })
    await waitFor(() => expect(next).toHaveFocus())
    await expect(next).toBeChecked()
    await expect(await canvas.findByRole("button", { name: "Sign up for Tue, Jan 19" })).toBeVisible()
  }
}
