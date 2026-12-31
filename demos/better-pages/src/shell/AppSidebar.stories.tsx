import { SidebarProvider } from "@buildkitgg/shadcn"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { readElsewhere } from "../../.storybook/others"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { AppSidebar } from "./AppSidebar"
import { SearchProvider } from "./SearchProvider"

const meta = {
  title: "Shell/Sidebar",
  component: AppSidebar,
  ...section,
  render: () => (
    <SidebarProvider>
      <SearchProvider>
        <AppSidebar />
      </SearchProvider>
    </SidebarProvider>
  )
} satisfies Meta<typeof AppSidebar>

export default meta
type Story = StoryObj<typeof meta>

export const NoPages: Story = { parameters: inSpace({ who: "ada" }) }

export const PeopleInPagesAndMentions: Story = {
  parameters: inSpace({
    who: "ada",
    prepare: async ({ grace, alan }) => {
      await addSamplePages("open-day-order", "open-day-sign", "open-day-bringing")
      await mentionAda(grace, "sandwiches", "can you bring these?")
      await readElsewhere(grace, "open-day-order")
      await readElsewhere(alan, "open-day-order")
    }
  }),
  play: async ({ canvas }) => {
    const link = await canvas.findByRole("link", { name: /^Running order/ })
    await waitFor(() => expect(within(link).getAllByRole("listitem")).toHaveLength(2))
    expect(await canvas.findByText("1")).toHaveTextContent("1 new")
  }
}

export const ForAGuest: Story = {
  parameters: inSpace({ who: "dorothy" }),
  play: async ({ canvas, userEvent }) => {
    const account = await canvas.findByRole("button", { name: /^Account: Dorothy Vaughan/ })
    await userEvent.click(account)
    const create = await screen.findByRole("menuitem", { name: "Create an account" })
    await waitFor(() => expect(create).toBeVisible())

    await userEvent.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await waitFor(() => expect(account).toHaveFocus())
  }
}
