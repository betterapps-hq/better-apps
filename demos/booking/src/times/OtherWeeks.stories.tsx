import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { OtherWeeks } from "./OtherWeeks"

const meta = {
  title: "Times/Other weeks",
  component: OtherWeeks,
  args: { taken: ["2027-01-18T10:00:00Z"], left: 5, timeZone: "Europe/London", onBook: fn() }
} satisfies Meta<typeof OtherWeeks>

export default meta
type Story = StoryObj<typeof meta>

export const OneTaken: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent("Mon, Jan 18 isn’t free at this time.")
    await userEvent.click(canvas.getByRole("button", { name: "Book the other 5" }))
    await expect(args.onBook).toHaveBeenCalledOnce()
  }
}

export const ThreeTaken: Story = {
  args: { taken: ["2027-01-18T10:00:00Z", "2027-01-25T10:00:00Z", "2027-02-08T10:00:00Z"], left: 3 }
}
