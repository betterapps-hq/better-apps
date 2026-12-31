import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, waitFor, within } from "storybook/test"
import { addSamplePages } from "../../.storybook/samples"
import { inSpace, section } from "../../.storybook/section"
import { pageSubject } from "../subjects"
import { CommentForm } from "./CommentForm"

const meta = {
  title: "Comments/Form",
  component: CommentForm,
  ...section,
  parameters: inSpace({ who: "ada", prepare: () => addSamplePages("open-day-order") }),
  args: {
    label: "New comment",
    placeholder: "Say something about these words",
    action: "Comment",
    target: pageSubject("open-day-order"),
    post: fn(async () => "comment"),
    onDone: fn(),
    onCancel: fn()
  }
} satisfies Meta<typeof CommentForm>

export default meta
type Story = StoryObj<typeof meta>

const note = (name: string, size = 20) => new File(["x".repeat(size)], name, { type: "text/plain" })
const picker = (within_: HTMLElement) => within_.querySelector<HTMLInputElement>("input[type=file]")!

export const Empty: Story = {}

export const ChangingAComment: Story = {
  args: { label: "Edit comment", placeholder: "", action: "Save", initial: "Is there a second door?" }
}

export const PostsWithTheKeyboard: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("textbox", { name: "New comment" }))
    await userEvent.keyboard("Two lines,{Enter}one comment.")
    expect(args.post).not.toHaveBeenCalled()

    await userEvent.keyboard("{Control>}{Enter}{/Control}")

    await waitFor(() => expect(args.onDone).toHaveBeenCalledOnce())
    expect(args.post).toHaveBeenCalledExactlyOnceWith("Two lines,\none comment.")
  }
}

export const EscapeClosesTheListFirst: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("textbox", { name: "New comment" }))
    await userEvent.keyboard("@")
    const people = await canvas.findByRole("list", { name: "People to mention" })
    await waitFor(() => expect(within(people).getAllByRole("button")).toHaveLength(4))

    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(canvas.queryByRole("list", { name: "People to mention" })).toBeNull())
    expect(args.onCancel).not.toHaveBeenCalled()

    await userEvent.keyboard("{Escape}")
    expect(args.onCancel).toHaveBeenCalledOnce()
  }
}

export const TooManyFiles: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    // The form asks the site how many files a comment takes.
    await waitFor(() => expect(picker(canvasElement)).toHaveAttribute("accept"))
    await userEvent.upload(
      picker(canvasElement),
      ["door", "sign", "chairs", "chalk", "moth"].map((name) => note(`${name}.txt`))
    )

    expect(await canvas.findByRole("alert")).toHaveTextContent(
      "A comment can have up to 4 files, so the rest weren’t added."
    )
    const files = await canvas.findByRole("list", { name: "Files to send" })
    expect(within(files).getAllByRole("listitem")).toHaveLength(4)
    await waitFor(() => expect(within(files).getAllByText("1 KB")).toHaveLength(4))
  }
}

export const FileTooLarge: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(picker(canvasElement)).toHaveAttribute("accept"))
    await userEvent.upload(picker(canvasElement), note("everything.txt", 10 * 1024 * 1024 + 1))
    expect(await canvas.findByRole("alert")).toHaveTextContent("It’s too large. Files can be up to 10 MB.")

    await userEvent.click(await canvas.findByRole("button", { name: "Remove everything.txt" }))

    await waitFor(() => expect(canvas.queryByRole("alert")).toBeNull())
  }
}
