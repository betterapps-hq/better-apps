import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { MoreAnswers } from "./MoreAnswers"

const meta = {
  title: "Answers/More answers",
  component: MoreAnswers,
  args: { shown: 50, found: 72, next: 100, onMore: fn() }
} satisfies Meta<typeof MoreAnswers>

export default meta
type Story = StoryObj<typeof meta>

export const ShowsTheRest: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Show 22 more" }))
    await expect(args.onMore).toHaveBeenCalledWith(100)
  }
}

export const AsManyAsThePageTakes: Story = {
  args: { shown: 5000, found: 7200, next: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^These are the newest 5,000\./)).toBeVisible()
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument()
  }
}
