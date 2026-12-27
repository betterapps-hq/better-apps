import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { writeElsewhere } from "../../.storybook/others"
import { page, type PageArgs } from "../../.storybook/page"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { commentOn, replyIn } from "../../test/client"
import { addPage } from "../../test/openDay"
import { network } from "../../test/workers/sockets"

const runningOrder = "/pages/open-day-order"

const meta = {
  title: "Pages/Page",
  ...page,
  args: {
    who: "ada",
    open: async () => {
      await addSamplePages("open-day-order")
      return runningOrder
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

/** Puts the caret at the end of the line that has these words. */
function goToEndOf(words: string) {
  const line = [...document.querySelectorAll(".page-text p")].find((each) => each.textContent.includes(words))
  document.getSelection()?.selectAllChildren(line!)
  document.getSelection()?.collapseToEnd()
}

/** Selects some words of the page, as dragging over them does. */
function select(words: string) {
  const line = [...document.querySelectorAll(".page-text p")].find((each) => each.textContent.includes(words))
  const text = line!.firstChild!
  const start = text.textContent!.indexOf(words)
  document.getSelection()?.setBaseAndExtent(text, start, text, start + words.length)
}

export const NothingWritten: Story = {
  args: {
    open: async () => {
      await addPage({ id: "open-day-new" })
      return "/pages/open-day-new"
    }
  }
}

export const WithText: Story = {}

export const ForSomeoneWhoOnlyReads: Story = { args: { who: "katherine" } }

export const OthersWriting: Story = {
  args: {
    open: async ({ grace, dorothy }) => {
      await addSamplePages("open-day-order")
      const tab = await writeElsewhere(grace, "open-day-order", "if Ada remembers")
      tab.select("sandwiches")
      await writeElsewhere(dorothy, "open-day-order", "sitting down")
      return runningOrder
    }
  },
  play: async () => {
    await waitFor(() =>
      expect([...document.querySelectorAll(".caret-name")].map((name) => name.textContent).toSorted()).toEqual([
        "Dorothy",
        "Grace"
      ])
    )
  }
}

export const CommentsOpen: Story = {
  args: {
    open: async ({ grace, alan }) => {
      await addSamplePages("open-day-order")
      await commentOn(alan, "open-day-order", "Grace at the front", "Is there a second door?")
      const thread = await mentionAda(grace, "sandwiches", "can you bring these?")
      await replyIn(alan, thread.id, "Cheese for me, please.")
      return `${runningOrder}?thread=${thread.id}`
    }
  },
  play: async ({ canvas }) => {
    const thread = await canvas.findByRole("article", { name: "Thread about “sandwiches”" })
    await waitFor(() => expect(within(thread).getAllByRole("article")).toHaveLength(2))
  }
}

export const NoPageHere: Story = { args: { open: () => "/pages/never-was" } }

export const Writes: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    text.focus()
    goToEndOf("Noon")

    await userEvent.keyboard(" Or anyone else does.")

    await waitFor(() => expect(text).toHaveTextContent("if Ada remembers. Or anyone else does."))
    await waitFor(() => expect(canvas.getByText("Saved")).toBeVisible())
  }
}

export const MakesWordsBold: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    text.focus()
    select("sandwiches")
    const format = await canvas.findByRole("toolbar", { name: "Format" })
    const bold = within(format).getByRole("button", { name: "Bold" })

    await userEvent.click(bold)

    await waitFor(() => expect(text.querySelector("strong")).toHaveTextContent("sandwiches"))
    await waitFor(() => expect(bold).toHaveAttribute("aria-pressed", "true"))
    await waitFor(() => expect(text).toHaveFocus())
  }
}

export const TurnsALineIntoAHeading: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    text.focus()
    select("sandwiches")

    await userEvent.click(await canvas.findByRole("button", { name: "Block: Text" }))
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Heading" }))

    expect(await within(text).findByRole("heading", { name: /^Noon: sandwiches/ })).toBeVisible()
    await waitFor(() => expect(text).toHaveFocus())
  }
}

export const PicksABlock: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    text.focus()
    goToEndOf("Five")
    await userEvent.keyboard("{Enter}/")
    const blocks = await canvas.findByRole("listbox", { name: "Blocks" })

    await userEvent.keyboard("quo")
    await waitFor(() => expect(within(blocks).getAllByRole("option")).toHaveLength(1))
    await userEvent.keyboard("{Enter}")

    await waitFor(() => expect(text.querySelector("blockquote")).toBeVisible())
    await waitFor(() => expect(canvas.queryByRole("listbox", { name: "Blocks" })).toBeNull())
  }
}

export const CommentsOnWords: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    text.focus()
    select("sandwiches")
    await userEvent.click(await canvas.findByRole("button", { name: "Comment" }))
    const draft = await canvas.findByRole("region", { name: "New comment" })
    const field = within(draft).getByRole("textbox", { name: "New comment" })
    await waitFor(() => expect(field).toHaveFocus())

    await userEvent.keyboard("Cheese or ham?")
    await userEvent.click(await within(draft).findByRole("button", { name: "Comment" }))

    const thread = await canvas.findByRole("article", { name: "Thread about “sandwiches”" })
    await waitFor(() => expect(within(thread).getByText("Cheese or ham?")).toBeVisible())
    expect(await canvas.findByRole("tab", { name: "Open 1" })).toBeVisible()
  }
}

export const KeepsWritingWithoutAConnection: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await canvas.findByRole("textbox", { name: "Page" })
    await waitFor(() => expect(canvas.getByText("Saved")).toBeVisible())
    network.pullTheCable()
    network.closeConnections()
    text.focus()
    goToEndOf("Noon")
    await userEvent.keyboard(" Or not.")
    expect(await canvas.findByText("Reconnecting…")).toBeVisible()
    expect(text).toHaveTextContent("if Ada remembers. Or not.")

    network.putTheCableBack()

    await waitFor(() => expect(canvas.getByText("Saved")).toBeVisible())
  }
}

export const DeletesThePage: Story = {
  play: async ({ canvas, userEvent }) => {
    const more = await canvas.findByRole("button", { name: "More" })
    const askToDelete = async () => {
      await userEvent.click(more)
      await userEvent.click(await screen.findByRole("menuitem", { name: "Delete page" }))
      return screen.findByRole("alertdialog", { name: "Delete “Running order”?" })
    }
    await askToDelete()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await canvas.findByRole("textbox", { name: "Page" })).toBeVisible()

    const dialog = await askToDelete()
    await userEvent.click(await within(dialog).findByRole("button", { name: "Delete page" }))

    expect(await canvas.findByText("No pages yet")).toBeVisible()
    expect(await screen.findByText("Page deleted")).toBeVisible()
  }
}
