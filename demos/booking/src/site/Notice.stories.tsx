import { Button } from "@buildkitgg/shadcn"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { CalendarClockIcon, CircleCheckIcon } from "lucide-react"
import { Notice } from "./Notice"

const meta = {
  title: "Booking pages/Notice",
  component: Notice,
  args: {
    icon: CircleCheckIcon,
    title: "You’re booked",
    about: "We’ve sent the details to julia@example.com."
  }
} satisfies Meta<typeof Notice>

export default meta
type Story = StoryObj<typeof meta>

export const GoodToKnow: Story = {}

export const SomethingToDecide: Story = {
  args: {
    icon: CalendarClockIcon,
    title: "Ada asks to move this lesson",
    about: "To Thursday, January 14, 4:00 PM to 5:00 PM.",
    children: (
      <>
        <Button>Accept</Button>
        <Button variant="outline">Keep the time</Button>
      </>
    )
  }
}
