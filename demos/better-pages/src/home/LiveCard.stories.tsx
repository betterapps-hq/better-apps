import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { addSamplePages } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { showWriter } from "../../.storybook/standIns/roomData"
import { isWriting } from "../people/person"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { LiveCard } from "./LiveCard"

/** The card for the space's only page, as the home page fills it in. */
function OnlyPage() {
  const [only] = useSpace().pages
  const { others } = useSpaceRoom()
  return only && <LiveCard page={only} writers={others.filter(isWriting)} />
}

const meta = {
  title: "Home/Live card",
  component: LiveCard,
  ...section,
  render: () => <OnlyPage />
} satisfies Meta<typeof LiveCard>

export default meta
type Story = StoryObj<{}>

export const ChangedByGrace: Story = {
  parameters: inSpace({ who: "ada", prepare: () => addSamplePages("open-day-order") })
}

export const GraceIsWriting: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: async ({ grace }) => {
      await addSamplePages("open-day-order")
      showWriter(grace, "open-day-order", "if Ada remembers")
    }
  }),
  play: async ({ canvas }) => {
    expect(await canvas.findByRole("region", { name: "Being written now" })).toBeVisible()
    expect(await canvas.findByText("Grace is writing")).toBeVisible()
  }
}
