import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { addSamplePages, mentionAda } from "../../.storybook/samples"

const meta = {
  title: "Pages/Mentions",
  ...page,
  args: { who: "ada", open: () => "/mentions" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NobodyYet: Story = {}

export const NewOnes: Story = {
  args: {
    open: async ({ grace, dorothy }) => {
      await addSamplePages("open-day-order")
      await mentionAda(grace, "sandwiches", "can you bring these?")
      await mentionAda(dorothy, "Grace at the front", "who opens the back door?")
      return "/mentions"
    }
  }
}

export const OpensTheComment: Story = {
  args: NewOnes.args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: /can you bring these/ }))

    const thread = await canvas.findByRole("article", { name: "Thread about “sandwiches”" })
    await waitFor(() => expect(thread).toHaveTextContent("@Ada can you bring these?"))
  }
}
