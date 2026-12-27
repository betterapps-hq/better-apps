import type { Meta, StoryObj } from "@storybook/react-vite"
import { section, seenBy } from "../.storybook/section"
import { ErrorMessage } from "./components"

const meta = {
  title: "Around a page/Error",
  component: ErrorMessage,
  ...section,
  parameters: seenBy({ who: "ada", on: "/notes" }),
  args: { error: new Error("The database is being moved. Try again in a minute."), reset: () => undefined }
} satisfies Meta<typeof ErrorMessage>

export default meta
type Story = StoryObj<typeof meta>

export const WithAReason: Story = {}

export const WithoutAReason: Story = { args: { error: "timeout" as never } }
