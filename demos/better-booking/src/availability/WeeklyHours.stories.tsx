import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, fn, within } from "storybook/test"
import { inApp } from "../../.storybook/section"
import { usualHours } from "./moreHours"
import { WeeklyHours } from "./WeeklyHours"

const meta: Meta<typeof WeeklyHours> = {
  title: "Availability/Weekly hours",
  component: WeeklyHours,
  decorators: [inApp],
  args: {
    hours: { MO: [usualHours], TU: [usualHours], WE: [usualHours], TH: [usualHours], FR: [usualHours] },
    timeZone: "Europe/London",
    isDisabled: false,
    onChange: fn(),
    onTimeZoneChange: fn()
  },
  render: function Render(args) {
    const [hours, setHours] = useState(args.hours)
    return (
      <WeeklyHours
        {...args}
        hours={hours}
        onChange={(next) => {
          setHours(next)
          args.onChange(next)
        }}
      />
    )
  }
}

export default meta
type Story = StoryObj<typeof WeeklyHours>

export const NineToFive: Story = {}

export const EveningsAndALongLunch: Story = {
  args: {
    hours: {
      MO: [
        ["09:00", "12:00"],
        ["14:00", "17:00"],
        ["18:00", "20:30"]
      ],
      TH: [["16:00", "20:30"]]
    }
  }
}

export const SeenBySomeoneWhoCannotChangeThem: Story = { args: { isDisabled: true } }

export const OpensOnSaturday: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const saturday = canvas.getByRole("switch", { name: "Saturday is available" })
    saturday.focus()
    await userEvent.keyboard(" ")
    await expect(saturday).toBeChecked()
    await expect(within(saturday.closest("li")!).getByRole("combobox", { name: /from/i })).toHaveTextContent("9:00 AM")
    await expect(args.onChange).toHaveBeenLastCalledWith({ ...args.hours, SA: [usualHours] })
  }
}
