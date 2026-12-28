import { ControlledDatePicker } from "@buildkitgg/shadcn-form-controls"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { CalendarBox } from "./CalendarBox"

afterEach(cleanup)

const picker = (onChange: (day: Date | null) => void) => (
  <ControlledDatePicker
    name="day"
    value={null}
    onChange={onChange}
    calendarProps={{ defaultMonth: new Date(2027, 0, 1), components: { Root: CalendarBox } }}
  />
)

it("keeps a day someone is pressing while the page draws itself again", async () => {
  const user = userEvent.setup()
  const onChange = vi.fn<(day: Date | null) => void>()
  const { rerender } = render(picker(vi.fn<(day: Date | null) => void>()))
  await user.click(screen.getByRole("button", { name: "Choose a date" }))
  const day = await screen.findByRole("button", { name: /January 20/ })
  await user.pointer({ keys: "[MouseLeft>]", target: day })
  rerender(picker(onChange))
  expect(day.isConnected).toBe(true)
  await user.pointer({ keys: "[/MouseLeft]", target: day })
  expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date(2027, 0, 20))
})
