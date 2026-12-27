import type { Meta, StoryObj } from "@storybook/react-vite"
import { useEffect, useEffectEvent } from "react"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../../.storybook/network"
import { addSamplePages, mentionAda } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { clientOf, commentOn, replyIn } from "../../test/client"
import type { OpenDay } from "../../test/openDay"
import { CommentsPanel } from "./CommentsPanel"
import { commentSubject } from "./reactionEmojis"
import { usePageComments } from "./usePageComments"

/** The comments of the running order, opened as its page opens them. */
function RunningOrder() {
  const comments = usePageComments({
    pageId: "open-day-order",
    threadId: undefined,
    others: [],
    share: () => undefined
  })
  const open = useEffectEvent(comments.open)
  useEffect(() => open(), [])
  return <CommentsPanel comments={comments} />
}

/** Three threads: one with replies and a reaction, one that's short and one that's resolved. */
async function someThreads({ ada, grace, alan, dorothy }: OpenDay) {
  await addSamplePages("open-day-order")
  const thread = await mentionAda(grace, "sandwiches", "can you bring these?")
  const reply = await replyIn(alan, thread.id, "Cheese for me, please.")
  await clientOf(grace).reactions.react({ ...commentSubject(reply.id), emoji: "👍" })
  await commentOn(dorothy, "open-day-order", "Grace at the front", "Is there a second door?")
  const { thread: done } = await commentOn(alan, "open-day-order", "sitting down", "Do we have a chair?")
  await clientOf(ada).comments.resolveThread({ threadId: done.id })
}

const meta = {
  title: "Comments/Panel",
  component: CommentsPanel,
  ...section,
  parameters: inSpace({ who: "ada", prepare: someThreads }),
  render: () => <RunningOrder />
} satisfies Meta<typeof CommentsPanel>

export default meta
type Story = StoryObj<{}>
type Play = Parameters<NonNullable<Story["play"]>>[0]

/** Opens the thread about the sandwiches. */
async function openThread({ canvas, userEvent }: Pick<Play, "canvas" | "userEvent">) {
  await userEvent.click(await canvas.findByRole("button", { name: "Open the thread about “sandwiches”" }))
  const thread = within(await canvas.findByRole("article", { name: "Thread about “sandwiches”" }))
  await thread.findByText("Cheese for me, please.")
  return thread
}

/** The comment that says something. */
const messageWith = (words: string) => within(screen.getByText(words).closest<HTMLElement>(".message")!)

export const NoComments: Story = {
  parameters: inSpace({ who: "ada", prepare: () => addSamplePages("open-day-order") })
}

export const OpenThreads: Story = {
  play: async ({ canvas }) => {
    expect(await canvas.findByText("1 reply")).toBeVisible()
    expect(await canvas.findByRole("tab", { name: "Open 2" })).toHaveAttribute("aria-selected", "true")
  }
}

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/comments/threads", { status: 503 }),
  play: async ({ canvas }) => {
    const problem = "The comments didn’t load. Check your connection and open them again."
    expect(await canvas.findByText(problem)).toBeVisible()
  }
}

export const ForSomeoneWhoOnlyReads: Story = {
  parameters: inSpace({ who: "katherine", prepare: someThreads }),
  play: async (context) => {
    const thread = await openThread(context)
    expect(thread.queryByRole("textbox")).toBeNull()
    expect(thread.queryByRole("button", { name: "Resolve" })).toBeNull()
  }
}

export const RepliesAgainAfterAFailure: Story = {
  play: async (context) => {
    const { userEvent } = context
    const thread = await openThread(context)
    const field = await thread.findByRole("textbox", { name: "Reply" })
    api.post("*/api/apps/comments/threads/:threadId/comments", { status: 503 })
    await userEvent.click(field)
    await userEvent.keyboard("Ham as well.")
    await userEvent.click(await thread.findByRole("button", { name: "Reply" }))
    expect(await thread.findByRole("alert")).toBeVisible()
    expect(field).toHaveTextContent("Ham as well.")

    api.reset()
    await userEvent.click(await thread.findByRole("button", { name: "Reply" }))

    await waitFor(() => expect(thread.getAllByRole("article")).toHaveLength(3))
    expect(messageWith("Ham as well.").getByText("Ada")).toBeVisible()
    await waitFor(() => expect(field).toHaveTextContent(/^$/))
    expect(thread.queryByRole("alert")).toBeNull()
  }
}

export const MentionsSomeoneAndAddsAFile: Story = {
  play: async (context) => {
    const { userEvent } = context
    const thread = await openThread(context)
    await userEvent.click(await thread.findByRole("textbox", { name: "Reply" }))
    await userEvent.keyboard("Over to @do")
    const people = await thread.findByRole("list", { name: "People to mention" })
    await waitFor(() => expect(within(people).getAllByRole("button")).toHaveLength(1))
    await userEvent.keyboard("{Enter}")
    const picker = document.querySelector<HTMLInputElement>("input[type=file]")!
    await userEvent.upload(picker, new File(["cheese, ham, bread"], "shopping list.txt", { type: "text/plain" }))
    await waitFor(() => expect(thread.getByRole("list", { name: "Files to send" })).toHaveTextContent("1 KB"))

    await userEvent.click(await thread.findByRole("button", { name: "Reply" }))

    const file = await thread.findByRole("link", { name: /shopping list\.txt/ })
    expect(messageWith("@Dorothy").getByRole("link")).toBe(file)
    await waitFor(() => expect(thread.queryByRole("list", { name: "Files to send" })).toBeNull())
  }
}

export const ReactsAndTakesItBack: Story = {
  play: async (context) => {
    const { userEvent } = context
    await openThread(context)
    const message = messageWith("Cheese for me, please.")
    await userEvent.click(await message.findByRole("button", { name: "Add a reaction" }))
    await userEvent.click(await screen.findByRole("button", { name: "Celebrate" }))
    const mine = await message.findByRole("button", { name: "Celebrate, 1 person" })
    await waitFor(() => expect(mine).toHaveAttribute("aria-pressed", "true"))
    await waitFor(() => expect(mine).toHaveFocus())

    await userEvent.keyboard("{Enter}")

    await waitFor(() => expect(message.queryByRole("button", { name: "Celebrate, 1 person" })).toBeNull())
    expect(await message.findByRole("button", { name: "Add a reaction" })).toBeVisible()
  }
}

export const ResolvesAndReopens: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const thread = await openThread(context)
    await userEvent.click(await thread.findByRole("button", { name: "Resolve" }))
    await userEvent.click(await canvas.findByRole("tab", { name: "Resolved 2" }))
    expect(await canvas.findByText("Do we have a chair?")).toBeVisible()

    await userEvent.click(await canvas.findByRole("button", { name: "Open the thread about “sandwiches”" }))
    await userEvent.click(await canvas.findByRole("button", { name: "Reopen" }))

    expect(await canvas.findByRole("tab", { name: "Resolved 1" })).toBeVisible()
    expect(await canvas.findByRole("tab", { name: "Open 2" })).toBeVisible()
  }
}

export const DeletesAComment: Story = {
  play: async (context) => {
    const { userEvent } = context
    const thread = await openThread(context)
    const askToDelete = async () => {
      await userEvent.click(messageWith("Cheese for me, please.").getByRole("button", { name: "More" }))
      await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
      return screen.findByRole("alertdialog", { name: "Delete this comment?" })
    }
    await askToDelete()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await thread.findByText("Cheese for me, please.")).toBeVisible()

    const question = await askToDelete()
    await userEvent.click(await within(question).findByRole("button", { name: "Delete comment" }))

    await waitFor(() => expect(thread.queryByText("Cheese for me, please.")).toBeNull())
    expect(await thread.findByText("This comment was deleted.")).toBeVisible()
  }
}
