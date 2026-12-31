import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { LoadError } from "./LoadError"

const meta = {
  title: "Components/Load error",
  component: LoadError,
  args: { of: { error: new Error("Your hours didn’t load. Check your connection."), refresh: fn(async () => null) } }
} satisfies Meta<typeof LoadError>

export default meta
type Story = StoryObj<typeof meta>

export const Failed: Story = {}

const loaded = { error: null, refresh: fn(async () => null) }
const failed = { error: new Error("The class didn’t load."), refresh: fn(async () => null) }

export const TriesOnlyWhatFailedAgain: Story = {
  args: { of: [loaded, failed] },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }))
    await expect(failed.refresh).toHaveBeenCalledOnce()
    await expect(loaded.refresh).not.toHaveBeenCalled()
  }
}
