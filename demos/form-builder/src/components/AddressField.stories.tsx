import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, fn } from "storybook/test"
import { AddressField } from "./AddressField"

const meta: Meta<typeof AddressField> = {
  title: "Components/Address field",
  component: AddressField,
  args: { label: "Ending", value: "", before: "btap.app/s/", onChange: fn() },
  render: function Render(args) {
    const [value, setValue] = useState(args.value)
    return <AddressField {...args} value={value} onChange={setValue} />
  }
}

export default meta
type Story = StoryObj<typeof AddressField>

export const IsFilledIn: Story = {
  play: async ({ canvas, userEvent }) => {
    const ending = canvas.getByLabelText("Ending")
    await userEvent.type(ending, "corner-shop")
    await expect(ending).toHaveValue("corner-shop")
  }
}

export const IsFree: Story = { args: { value: "corner-shop", isFree: true, hint: "Nobody else has this one." } }

export const IsTaken: Story = {
  args: { value: "library", error: "Someone has that one. Try another." },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Ending")).toHaveAccessibleDescription(/Someone has that one/)
  }
}
