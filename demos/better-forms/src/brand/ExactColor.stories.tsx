import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, fn } from "storybook/test"
import { ExactColor } from "./ExactColor"

const meta: Meta<typeof ExactColor> = {
  title: "Brand/Exact color",
  component: ExactColor,
  args: { value: "#2C51D2", onPick: fn() },
  render: function Render({ value, onPick }) {
    const [color, setColor] = useState(value)
    return (
      <ExactColor
        value={color}
        onPick={(picked) => {
          setColor(picked)
          onPick(picked)
        }}
      />
    )
  }
}

export default meta
type Story = StoryObj<typeof ExactColor>

export const TakesACode: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const code = canvas.getByLabelText("Or type your exact color")
    await userEvent.clear(code)
    await userEvent.type(code, "0a7053")
    await expect(args.onPick).toHaveBeenLastCalledWith("#0A7053")
    await userEvent.tab()
    await expect(code).toHaveValue("#0A7053")
  }
}

export const SaysWhenItIsNotAColor: Story = {
  play: async ({ canvas, userEvent }) => {
    const code = canvas.getByLabelText("Or type your exact color")
    await userEvent.clear(code)
    await userEvent.type(code, "green")
    await expect(code).toBeInvalid()
    await expect(code).toHaveAccessibleDescription(/./)
  }
}
