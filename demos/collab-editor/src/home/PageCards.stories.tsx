import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { readElsewhere, writeElsewhere } from "../../.storybook/others"
import { addSamplePages } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { addPage } from "../../test/openDay"
import { useSpace } from "../spaces/useSpace"
import { PageCards } from "./PageCards"

/** The cards for every page in the space. */
const AllPages = () => <PageCards pages={useSpace().pages} />

const meta = {
  title: "Home/Page cards",
  component: PageCards,
  ...section,
  render: () => <AllPages />
} satisfies Meta<typeof PageCards>

export default meta
type Story = StoryObj<{}>

export const WithPeopleInThem: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: async ({ grace, alan, katherine, dorothy }) => {
      await addSamplePages("open-day-order", "open-day-sign", "open-day-bringing")
      await writeElsewhere(grace, "open-day-order", "if Ada remembers")
      await Promise.all([alan, katherine, dorothy].map((person) => readElsewhere(person, "open-day-sign")))
    }
  }),
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByRole("link", { name: /Grace is writing/ })).toBeVisible())
    await waitFor(() => expect(canvas.getByRole("link", { name: /3 people reading/ })).toBeVisible())
  }
}

export const NothingWritten: Story = { parameters: inSpace({ who: "ada", prepare: () => addPage() }) }

export const LongTitle: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: () =>
      addPage({
        title: "Everything we said we would do differently next year and then forgot to write down",
        words: "Start with the kettle."
      })
  })
}
