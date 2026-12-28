import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillStudio } from "../../test/samples"

const meta = {
  title: "Pages/Event type",
  ...page,
  args: { who: "ada", open: () => "/event-types/new" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NewEventType: Story = {}

export const EverySetting: Story = {
  args: {
    open: async (studio) => {
      const { id } = await studio.addLesson({
        description: "Scales, and a piece you like.",
        location: "18 Hollis Street",
        isLocationPublic: true,
        recurrence: "FREQ=WEEKLY",
        maxOccurrences: 8,
        maxPerDay: 3,
        bufferAfter: 15,
        requiresConfirmation: true,
        metadata: { canAddFiles: true }
      })
      return `/event-types/${id}`
    }
  }
}

export const SharedByTwoHosts: Story = {
  args: {
    open: async (studio) => {
      const { id } = await studio.addLesson({
        hosts: [{ userId: "ada" }, { userId: "omar" }],
        availabilityMethod: "maxFairness"
      })
      return `/event-types/${id}`
    }
  }
}

export const NeedsAName: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Create event type" }))
    const name = canvas.getByLabelText(labelled("Name"))
    await expect(name).toBeInvalid()
    await userEvent.type(name, "Singing lesson")
    await userEvent.click(canvas.getByRole("button", { name: "Create event type" }))
    await expect(await canvas.findByRole("heading", { level: 1, name: "Singing lesson" })).toBeVisible()
  }
}

export const InOneOfTheRooms: Story = {
  args: { open: async (studio) => `/event-types/${(await fillStudio(studio))("piano-lesson")}` }
}
