import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { inApp } from "../../.storybook/section"
import { HoursChanges } from "./HoursChanges"
import type { HoursChange } from "./hoursForm"

const halfTerm: HoursChange = { from: "2027-02-15", to: "2027-02-19", hours: [], note: "half-term" }
const shortDay: HoursChange = { date: "2027-01-14", hours: [["09:00", "12:30"]] }
const lastYear: HoursChange = { date: "2026-12-28", hours: [], note: "Christmas" }

const meta = {
  title: "Availability/Time off and changes",
  component: HoursChanges,
  decorators: [inApp],
  args: { changes: [halfTerm, shortDay, lastYear], timeZone: "Europe/London", isDisabled: false, onChange: fn() }
} satisfies Meta<typeof HoursChanges>

export default meta
type Story = StoryObj<typeof meta>

export const AWeekOffAndAShortDay: Story = {
  play: async ({ canvas }) => {
    // The soonest first, without the ones that are over.
    const changes = canvas.getAllByRole("listitem").map(({ textContent }) => textContent)
    await expect(changes).toHaveLength(2)
    await expect(changes[0]).toContain("9:00 AM to 12:30 PM only")
    await expect(changes[1]).toContain("Off, half-term")
  }
}

export const NothingComingUp: Story = { args: { changes: [lastYear] } }

export const SeenBySomeoneWhoCannotChangeThem: Story = { args: { isDisabled: true } }

export const RemovesOne: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^Remove .*14/ }))
    await expect(args.onChange).toHaveBeenCalledExactlyOnceWith([halfTerm, lastYear])
  }
}
