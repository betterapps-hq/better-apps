import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { network } from "../../test/workers/sockets"

const meta = {
  title: "Pages/Did not load",
  ...page,
  args: {
    who: "ada",
    open: () => {
      network.pullTheCable()
      return "/"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NoConnection: Story = {}

export const LoadsOnceItIsBack: Story = {
  play: async ({ canvas, userEvent }) => {
    const again = await canvas.findByRole("button", { name: "Try again" })
    network.putTheCableBack()

    await userEvent.click(again)

    expect(await canvas.findByRole("heading", { name: "Open day" })).toBeVisible()
    expect(canvas.queryByText("This didn’t load")).toBeNull()
  }
}
