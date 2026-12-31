import type { Meta, StoryObj } from "@storybook/react-vite"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { MentionsCard } from "./MentionsCard"

const meta = {
  title: "Home/Mentions card",
  component: MentionsCard,
  ...section
} satisfies Meta<typeof MentionsCard>

export default meta
type Story = StoryObj<typeof meta>

export const NobodyYet: Story = { parameters: inSpace({ who: "ada" }) }

export const MoreThanItShows: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: async ({ grace, dorothy }) => {
      await addSamplePages("open-day-order")
      await mentionAda(grace, "sandwiches", "can you bring these?")
      await mentionAda(dorothy, "Grace at the front", "who opens the back door?")
      await mentionAda(grace, "races the machine", "will you keep the score?")
      await mentionAda(grace, "count the visitors", "last year nobody did, and we locked someone in overnight.")
    }
  })
}
