import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, screen, waitFor } from "storybook/test"
import { DeleteDialog } from "./DeleteDialog"

const meta = {
  title: "Dialogs/Delete dialog",
  component: DeleteDialog,
  args: {
    title: "Delete “What’s broken?”",
    about: "This deletes the form and its 38 answers, with their files, for good. Its links stop working.",
    name: "What’s broken?",
    label: "Type the form’s name to delete it",
    action: "Delete the form",
    onDelete: fn(async () => undefined),
    onClose: fn()
  }
} satisfies Meta<typeof DeleteDialog>

export default meta
type Story = StoryObj<typeof meta>

/** A straight quote counts as a curly one, since that's what a keyboard has. */
export const DeletesOnceTheNameIsTyped: Story = {
  play: async ({ args, userEvent }) => {
    const confirm = await screen.findByRole("button", { name: "Delete the form" })
    await expect(confirm).toBeDisabled()
    await userEvent.type(screen.getByRole("textbox"), "what's broken?{Enter}")
    await waitFor(() => expect(args.onDelete).toHaveBeenCalledOnce())
  }
}

export const SaysWhyItIsNotDeleted: Story = {
  args: {
    onDelete: fn(async () => {
      throw new Error("Only an owner can delete a form.")
    })
  },
  play: async ({ userEvent }) => {
    await userEvent.type(await screen.findByRole("textbox"), "What’s broken?{Enter}")
    await expect(await screen.findByRole("alert")).toHaveTextContent("Only an owner can delete a form.")
  }
}
