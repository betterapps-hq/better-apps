import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { writeElsewhere } from "../../.storybook/others"
import { addSamplePages } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { openDay } from "../../test/openDay"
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

export const FollowsWhatSomeoneWrites: Story = {
  parameters: inSpace({ who: "ada", prepare: () => addSamplePages("open-day-order") }),
  play: async ({ canvas }) => {
    await canvas.findByRole("region", { name: "Changed last" })
    const { grace } = openDay
    const tab = await writeElsewhere(grace, "open-day-order", "if Ada remembers")

    tab.write(" the bread")

    const card = await canvas.findByRole("region", { name: "Being written now" })
    await waitFor(() => expect(card).toHaveTextContent("if Ada remembers the bread"))
    expect(await canvas.findByText("Grace is writing")).toBeVisible()
  }
}
