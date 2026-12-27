import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { readElsewhere, writeElsewhere } from "../../.storybook/others"
import { page, type PageArgs } from "../../.storybook/page"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { createSpace, openSpace } from "../spaces/spaces.functions"

const meta = { title: "Pages/Home", ...page, args: { who: "ada", open: () => "/" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NoPages: Story = {}

export const OnePage: Story = {
  args: {
    open: async () => {
      await addSamplePages("open-day-order")
      return "/"
    }
  }
}

export const PeopleWritingAndMentions: Story = {
  args: {
    open: async ({ grace, dorothy, katherine }) => {
      await addSamplePages(
        "open-day-sign",
        "open-day-order",
        "open-day-bringing",
        "open-day-questions",
        "open-day-plan"
      )
      await mentionAda(grace, "sandwiches", "can you bring these?")
      await mentionAda(dorothy, "Grace at the front", "who opens the back door?")
      await writeElsewhere(grace, "open-day-order", "if Ada remembers")
      await writeElsewhere(dorothy, "open-day-order", "sitting down")
      await readElsewhere(katherine, "open-day-sign")
      return "/"
    }
  },
  play: async () => {
    const live = await screen.findByRole("region", { name: "Being written now" })
    await waitFor(() => expect(within(live).getByText("Grace and Dorothy are writing")).toBeVisible())
    expect(await screen.findByText("Katherine is reading")).toBeVisible()
  }
}

export const ForSomeoneWhoOnlyReads: Story = {
  args: {
    who: "katherine",
    open: async () => {
      await addSamplePages("open-day-order", "open-day-sign")
      return "/"
    }
  }
}

export const StartsAPage: Story = {
  play: async ({ canvas, userEvent }) => {
    const main = within(await canvas.findByRole("main"))
    await userEvent.click(await main.findByRole("button", { name: "New page" }))

    const text = await canvas.findByRole("textbox", { name: "Page" })
    await waitFor(() => expect(text).toHaveFocus())
    expect(await canvas.findByRole("link", { name: "Open day" })).toBeVisible()
  }
}

export const FindsAPageByItsWords: Story = {
  args: PeopleWritingAndMentions.args,
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole("region", { name: "More pages" })
    await userEvent.keyboard("{Control>}k{/Control}")
    const search = await screen.findByRole("dialog", { name: "Search" })
    await userEvent.type(await within(search).findByRole("combobox"), "sandwiches")
    await waitFor(() => expect(within(search).getAllByRole("option")).toHaveLength(2))

    await userEvent.keyboard("{ArrowDown}{Enter}")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await canvas.findByRole("heading", { name: "Who’s bringing what" })).toBeVisible()
  }
}

export const FindsNothing: Story = {
  args: OnePage.args,
  play: async ({ canvas, userEvent }) => {
    const button = (await canvas.findAllByRole("button", { name: "Search" }))[0]!
    await userEvent.click(button)
    const search = await screen.findByRole("dialog", { name: "Search" })
    await userEvent.type(await within(search).findByRole("combobox"), "fireworks")
    expect(await within(search).findByText("No page has “fireworks” in it.")).toBeVisible()

    await userEvent.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(button).toHaveFocus())
  }
}

export const OpensAnotherSpace: Story = {
  args: {
    open: async ({ ada, spaceId }) => {
      await ada.ask(() => createSpace({ data: { name: "Winter workshop" } }))
      await ada.ask(() => openSpace({ data: { spaceId } }))
      return "/"
    }
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Space: Open day/ }))

    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Winter workshop" }))

    expect(await canvas.findByRole("heading", { name: "Winter workshop" })).toBeVisible()
  }
}
