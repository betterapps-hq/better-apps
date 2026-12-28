import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Brand",
  ...page,
  args: { who: "Alex", address: "/brand" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const InTheDark: Story = { globals: { theme: "dark" } }

/** A logo with a green sign on white, so the browser finds the green in it. */
const logo = new File(
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">
      <rect width="80" height="80" fill="#fff"/><circle cx="40" cy="40" r="32" fill="#0A7053"/></svg>`
  ],
  "sign.svg",
  { type: "image/svg+xml" }
)

export const FindsTheColorsOfALogo: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole("button", { name: "Change it" })
    await userEvent.upload(document.querySelector<HTMLInputElement>("input[type=file]")!, logo)
    const green = await canvas.findByRole("radio", { name: /#0A7053/ })
    await waitFor(() => expect(green).toBeChecked())
    await userEvent.click(canvas.getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(canvas.getByRole("button", { name: "Save changes" })).toHaveAttribute("aria-disabled"))
  }
}
