import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { PhoneTabs } from "./PhoneTabs"

const meta = {
  title: "Shell/Phone tabs",
  component: PhoneTabs,
  ...section,
  // Only phones have them.
  globals: { viewport: { value: "mobile1", isRotated: false } }
} satisfies Meta<typeof PhoneTabs>

export default meta
type Story = StoryObj<typeof meta>

export const NothingNew: Story = { parameters: inSpace({ who: "ada" }) }

export const NewMention: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: async ({ grace }) => {
      await addSamplePages("open-day-order")
      await mentionAda(grace, "sandwiches", "can you bring these?")
    }
  }),
  play: async ({ canvas }) => {
    expect(await canvas.findByRole("link", { name: "Mentions 1 new" })).toBeVisible()
  }
}
