import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, fn } from "storybook/test"
import { AddressField } from "./AddressField"

const meta: Meta<typeof AddressField> = {
  title: "Components/Address field",
  component: AddressField,
  args: {
    label: "Address",
    value: "piano-lesson",
    before: "hollisstreet.com/",
    hint: "Letters, numbers and dashes.",
    onChange: fn()
  },
  render: function Render(args) {
    const [value, setValue] = useState(args.value)
    return (
      <AddressField
        {...args}
        value={value}
        onChange={(next) => {
          setValue(next)
          args.onChange(next)
        }}
      />
    )
  }
}

export default meta
type Story = StoryObj<typeof AddressField>

export const AfterTheDomain: Story = {}

export const BeforeTheDomain: Story = {
  args: { label: "Subdomain", value: "hollis-street", before: "", after: ".betterbooking.app" }
}

export const Taken: Story = {
  args: { error: "Another page has this address." },
  play: async ({ canvas, userEvent }) => {
    const field = canvas.getByRole("textbox", { name: "Address" })
    await expect(field).toBeInvalid()
    await expect(field).toHaveAccessibleDescription("Another page has this address. Letters, numbers and dashes.")

    await userEvent.type(field, "-2")
    await expect(field).toHaveValue("piano-lesson-2")
  }
}
