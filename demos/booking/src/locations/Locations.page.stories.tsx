import type { Meta, StoryObj } from "@storybook/react-vite"
import { page, type PageArgs } from "../../.storybook/page"
import { fillStudio } from "../../test/samples"

const meta = {
  title: "Pages/Locations",
  ...page,
  args: { who: "ada", open: () => "/locations" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const TwoBuildings: Story = {
  args: {
    open: async (studio) => {
      await fillStudio(studio)
      return "/locations"
    }
  }
}

export const NoneYet: Story = {}

export const OneBuilding: Story = {
  args: {
    open: async (studio) => {
      const idOf = await fillStudio(studio)
      return `/locations/${idOf("the-annex")}`
    }
  }
}

export const NewLocation: Story = { args: { open: () => "/locations/new" } }
