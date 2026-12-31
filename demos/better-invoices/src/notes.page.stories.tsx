import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { call } from "../test/visitor"

const meta = {
  title: "Pages/Notes",
  ...page,
  args: { who: "alan", at: "/notes" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NoNotes: Story = {}

export const NotesFromEveryone: Story = {
  args: {
    before: async () => {
      await call("grace", "POST /notes", { text: "Close October by Friday." })
      await call("ada", "POST /notes", { text: "Harbor Light moved their account to a new bank. Ask for the details." })
      await call("alan", "POST /notes", { text: "Call the printer." })
    }
  }
}

export const AddsANoteAfterAFailure: Story = {
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByRole("textbox", { name: "New note" })
    const add = canvas.getByRole("button", { name: "Add note" })
    await userEvent.type(field, "   ")
    await userEvent.click(add)
    expect(await canvas.findByRole("alert")).toHaveTextContent("Write a note first.")
    await userEvent.clear(field)

    api.post("*/api/apps/notes", { status: 503 })
    await userEvent.type(field, "Call the printer")
    await userEvent.click(add)
    await waitFor(() => expect(canvas.getByRole("alert")).toHaveTextContent("The note couldn't be added."))
    expect(field).toHaveValue("Call the printer")

    api.reset()
    await userEvent.click(add)
    expect(await canvas.findByText("Call the printer", { selector: ".comment-body" })).toBeVisible()
    expect(field).toHaveValue("")
    expect(canvas.queryByRole("alert")).toBeNull()
  }
}
