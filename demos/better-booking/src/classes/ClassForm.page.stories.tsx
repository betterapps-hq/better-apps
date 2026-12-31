import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillStudio, fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Class form",
  ...page,
  args: { who: "grace", open: () => "/classes/new" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NewClass: Story = {}

export const AClassToChange: Story = {
  args: { open: async (studio) => `/classes/${(await fillWeek(studio)).seriesId}/edit` }
}

export const ShowsTheDatesARuleGives: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(labelled("Name")), "Choir")
    await userEvent.click(canvas.getByRole("button", { name: "Create class" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Choir" })).toBeVisible()
    await expect(await canvas.findByRole("table", { name: "Dates of Choir" })).toBeVisible()
    await expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  }
}

/** Opens a new class in the studio that the demo starts with. */
async function newClass(studio: Parameters<PageArgs["open"]>[0]) {
  await fillStudio(studio)
  return "/classes/new"
}

export const ARoomThatIsTakenOnSomeDates: Story = {
  args: { open: newClass },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(labelled("Name")), "Ukulele club")
    await userEvent.click(canvas.getByRole("radio", { name: "Hall" }))
    await expect(await canvas.findByText(/^The Hall isn’t free on \d dates$/)).toBeVisible()
    await expect(canvas.getByRole("button", { name: "Create class" })).toBeDisabled()
  }
}

export const TwoRoomsThatShareTheDates: Story = {
  args: { open: newClass },
  play: async (context) => {
    await ARoomThatIsTakenOnSomeDates.play?.(context)
    const { canvas, userEvent } = context
    await userEvent.click(canvas.getByRole("button", { name: /^Use the Studio on/ }))
    // Both buildings are closed over half-term.
    await userEvent.click(await canvas.findByRole("button", { name: "Skip it" }))
    await expect(await canvas.findByText("Every date has a room")).toBeVisible()
    await expect(canvas.getByRole("button", { name: "Create class" })).toBeEnabled()
  }
}

export const CreatesAClassInTwoRooms: Story = {
  args: { open: newClass },
  play: async (context) => {
    await TwoRoomsThatShareTheDates.play?.(context)
    const { canvas, userEvent } = context
    await userEvent.click(canvas.getByRole("button", { name: "Create class" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Ukulele club" })).toBeVisible()
    const dates = await canvas.findByRole("table", { name: "Dates of Ukulele club" })
    await expect(within(dates).getAllByText("Hall")).not.toHaveLength(0)
    await expect(within(dates).getAllByText("Studio")).not.toHaveLength(0)
  }
}

export const AClassThatMovesToAnotherRoom: Story = {
  args: {
    open: async (studio) => `/classes/${(await fillStudio(studio))("beginner-guitar")}/edit`
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("radio", { name: "Studio" }))
    await expect(await canvas.findByRole("region", { name: "Dates of this class" })).toBeVisible()
  }
}
