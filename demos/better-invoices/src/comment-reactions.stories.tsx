import { useThread, useThreads } from "@better-apps/comments/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { api } from "../.storybook/network"
import { section, seenBy } from "../.storybook/section"
import type { CommentTypes } from "./app-types"
import { CommentReactions } from "./comment-reactions"

interface ReactionsProps {
  readOnly?: boolean
}

function ReactionsInThread({ threadId, ...props }: ReactionsProps & { threadId: string }) {
  const [first] = useThread<CommentTypes>(threadId).comments
  return first ? <CommentReactions commentId={first.id} {...props} /> : null
}

/** The reactions to the first comment on INV-1012. */
function Reactions(props: ReactionsProps) {
  const [thread] = useThreads<CommentTypes>({ subjectType: "invoice", subjectId: "inv-1012" }).threads
  return thread ? <ReactionsInThread threadId={thread.id} {...props} /> : null
}

const meta = {
  title: "Comments/Reactions",
  component: Reactions,
  ...section,
  parameters: seenBy({ who: "grace", on: "/invoices/inv-1012" })
} satisfies Meta<typeof Reactions>

export default meta
type Story = StoryObj<typeof meta>

export const FromTwoPeople: Story = {}

export const OnlyToRead: Story = { args: { readOnly: true } }

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/reactions", { status: 503 })
}

export const SaysWhoReacted: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.hover(await canvas.findByRole("button", { name: "Celebrate, 2 reactions" }))
    await waitFor(() => expect(screen.getByText(/^Celebrate from/)).toHaveTextContent("Ada Lovelace"))
    expect(screen.getByText(/^Celebrate from/)).toHaveTextContent("Alan Turing")
  }
}

export const ReactsAndTakesItBack: Story = {
  play: async ({ canvas, userEvent }) => {
    const add = await canvas.findByRole("button", { name: "Add a reaction" })
    add.focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("button", { name: "Looking" }))
    const mine = await canvas.findByRole("button", { name: "Looking, 1 reaction" })
    expect(mine).toHaveAttribute("aria-pressed", "true")
    await waitFor(() => expect(mine).toHaveFocus())

    await waitFor(() => expect(mine).toHaveAttribute("aria-disabled", "false"))
    await userEvent.keyboard("{Enter}")
    await waitFor(() => expect(canvas.getByRole("button", { name: "Add a reaction" })).toHaveFocus())
    expect(canvas.queryByRole("button", { name: /^Looking/ })).toBeNull()
  }
}
