import type { Meta, StoryObj } from "@storybook/react-vite"
import { section, seenBy } from "../.storybook/section"
import { NotFound } from "./components"

const meta = {
  title: "Around a page/Not found",
  component: NotFound,
  ...section,
  parameters: seenBy({ who: "ada", on: "/nothing-here" })
} satisfies Meta<typeof NotFound>

export default meta
type Story = StoryObj<typeof meta>

export const NothingAtThisAddress: Story = {}
