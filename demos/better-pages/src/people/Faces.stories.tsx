import type { Meta, StoryObj } from "@storybook/react-vite"
import { inSpace, section } from "../../.storybook/section"
import { openDay } from "../../test/openDay"
import { Faces } from "./Faces"

const everyone = () =>
  [openDay.ada, openDay.grace, openDay.dorothy, openDay.katherine, openDay.alan, openDay.noor].map(({ id, name }) => ({
    userId: id,
    name,
    status: "present"
  }))

const meta = {
  title: "People/Faces",
  component: Faces,
  ...section,
  parameters: inSpace({ who: "ada" })
} satisfies Meta<typeof Faces>

export default meta
type Story = StoryObj<{}>

export const EveryoneFits: Story = {
  render: () => <Faces people={everyone().slice(0, 5)} viewerId={openDay.ada.id} label="Who’s here" />
}

export const MoreThanFit: Story = { render: () => <Faces people={everyone()} label="Who’s here" /> }

export const SomeoneAway: Story = {
  render: () => (
    <Faces
      people={everyone()
        .slice(0, 3)
        .map((person) => (person.name === "Grace Hopper" ? { ...person, status: "away" } : person))}
      label="Who’s here"
    />
  )
}
