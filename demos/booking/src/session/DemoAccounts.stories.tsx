import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { demoPeople } from "../demo/demoPeople"
import { DemoAccounts } from "./DemoAccounts"

const meta = {
  title: "Session/Demo accounts",
  component: DemoAccounts,
  args: { people: demoPeople, onSignIn: fn() }
} satisfies Meta<typeof DemoAccounts>

export default meta
type Story = StoryObj<typeof meta>

export const OneForEachRole: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Sign in as Grace Hopper" }))
    await expect(args.onSignIn).toHaveBeenCalledExactlyOnceWith("grace@example.com")
  }
}
