import type { Meta, StoryObj } from "@storybook/react-vite"
import { EditorContent, useEditor } from "@tiptap/react"
import { useState } from "react"
import { expect, fn, screen, waitFor, within } from "storybook/test"
import { rangeOf } from "../../test/rangeOf"
import { firstDoc } from "../text/firstText"
import { extensionsFor } from "./extensions"
import { FormatButtons } from "./FormatButtons"

interface OnAPageProps {
  /** The words of the running order that are selected. */
  selected: string
  canWrite: boolean
  onComment(): void
}

/** The buttons, over a page they change. */
function OnAPage({ selected, canWrite, onComment }: OnAPageProps) {
  const [extensions] = useState(() => extensionsFor(firstDoc("open-day-order")))
  const editor = useEditor({
    extensions,
    editable: canWrite,
    editorProps: { attributes: { class: "page-text", role: "textbox", "aria-label": "Page", tabindex: "0" } },
    onCreate: ({ editor: ready }) => void ready.chain().focus().setTextSelection(rangeOf(ready, selected)).run()
  })
  return (
    editor && (
      <>
        <div className="selection-toolbar machine" style={{ position: "static", width: "fit-content" }}>
          <FormatButtons editor={editor} onComment={onComment} />
        </div>
        <EditorContent editor={editor} />
      </>
    )
  )
}

const meta = {
  title: "Editor/Format buttons",
  component: OnAPage,
  args: { selected: "sandwiches", canWrite: true, onComment: fn() }
} satisfies Meta<typeof OnAPage>

export default meta
type Story = StoryObj<typeof meta>
type Play = Parameters<NonNullable<Story["play"]>>[0]

/** The page, once its words are selected. It takes the focus a moment after it's there. */
async function pageWithSelection({ canvas }: Pick<Play, "canvas">) {
  const text = await canvas.findByRole("textbox", { name: "Page" })
  await waitFor(() => expect(text).toHaveFocus())
  return text
}

export const ForSomeoneWhoWrites: Story = {}

export const ForSomeoneWhoOnlyComments: Story = {
  args: { canWrite: false },
  play: async ({ args, canvas, userEvent }) => {
    const format = within(await canvas.findByRole("toolbar", { name: "Format" }))
    await waitFor(() => expect(format.getAllByRole("button")).toHaveLength(1))

    await userEvent.click(await format.findByRole("button", { name: "Comment" }))

    expect(args.onComment).toHaveBeenCalledOnce()
  }
}

export const MovesWithTheArrowKeys: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await pageWithSelection({ canvas })
    const format = within(await canvas.findByRole("toolbar", { name: "Format" }))
    const bold = await format.findByRole("button", { name: "Bold" })
    bold.focus()

    await userEvent.keyboard("{ArrowRight}")
    const italic = await format.findByRole("button", { name: "Italic" })
    await waitFor(() => expect(italic).toHaveFocus())
    await userEvent.keyboard("{ArrowLeft} ")

    await waitFor(() => expect(text.querySelector("strong")).toHaveTextContent("sandwiches"))
    await waitFor(() => expect(text).toHaveFocus())
  }
}

export const LinksWordsToAnEmailAddress: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await pageWithSelection({ canvas })
    await userEvent.click(await canvas.findByRole("button", { name: "Link" }))
    const field = await canvas.findByRole("textbox", { name: "Link address" })
    await waitFor(() => expect(field).toHaveFocus())
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(text).toHaveFocus())
    expect(within(text).queryByRole("link")).toBeNull()

    await userEvent.click(await canvas.findByRole("button", { name: "Link" }))
    await userEvent.type(await canvas.findByRole("textbox", { name: "Link address" }), "ada@example.com{Enter}")

    expect(await within(text).findByRole("link", { name: "sandwiches" })).toHaveAttribute(
      "href",
      "mailto:ada@example.com"
    )
  }
}

export const MakesAHeading: Story = {
  play: async ({ canvas, userEvent }) => {
    const text = await pageWithSelection({ canvas })
    await userEvent.click(await canvas.findByRole("button", { name: /Text/ }))

    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Heading" }))

    expect(await within(text).findByRole("heading", { name: /^Noon: sandwiches/ })).toBeVisible()
  }
}
