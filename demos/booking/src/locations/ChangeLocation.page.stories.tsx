import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within, type UserEventObject } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { fillStudio } from "../../test/samples"

const meta = {
  title: "Pages/Change a location",
  ...page,
  args: {
    who: "ada",
    open: async (studio) => {
      const idOf = await fillStudio(studio)
      return `/locations/${idOf("the-annex")}`
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

const press = async (userEvent: UserEventObject, name: string) =>
  userEvent.click(await screen.findByRole("button", { name }))
const dialogCalled = async (name: string) => within(await screen.findByRole("dialog", { name }))

export const AddARoom: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "Add room")
    const dialog = await dialogCalled("Add a room")
    await waitFor(async () => expect(dialog.getByLabelText(labelled("Name"))).toHaveFocus())
  }
}

export const RoomMenu: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "More for Hall")
    const item = await screen.findByRole("menuitem", { name: "Edit room" })
    // The menu is see-through in its first frame.
    await waitFor(() => expect(item).toBeVisible())
  }
}

export const EditARoom: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "More for Hall")
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit room" }))
    const dialog = await dialogCalled("Edit room")
    await expect(dialog.getByLabelText(labelled("Name"))).toHaveValue("Hall")
    await expect(await dialog.findByRole("button", { name: "Change photo" })).toBeVisible()
  }
}

export const RoomStillInUse: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "More for Hall")
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove room" }))
    const dialog = await dialogCalled("Hall is still in use")
    await expect(dialog.getByRole("link", { name: /^Beginner guitar/ })).toBeVisible()
  }
}

export const EditTheLocation: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "Edit location")
    const dialog = await dialogCalled("Edit location")
    await expect(dialog.getByLabelText(labelled("Name"))).toHaveValue("The Annex")
  }
}

export const OpeningHours: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "Change opening hours")
    const dialog = await dialogCalled("Opening hours")
    await expect(dialog.getByRole("switch", { name: "Sunday is open" })).not.toBeChecked()
  }
}

export const ClosedDay: Story = {
  play: async ({ userEvent }) => {
    await press(userEvent, "Add a closed day or other hours")
    const dialog = await dialogCalled("Add a closed day or other hours")
    await userEvent.click(dialog.getByRole("button", { name: /January 20/ }))
    await expect(dialog.getByRole("switch", { name: "Closed all day" })).toBeChecked()
  }
}

export const AddsAndRemovesARoomWithTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    ;(await canvas.findByRole("button", { name: "Add room" })).focus()
    await userEvent.keyboard("{Enter}")
    const dialog = await dialogCalled("Add a room")
    await waitFor(async () => expect(dialog.getByLabelText(labelled("Name"))).toHaveFocus())
    await userEvent.keyboard("Rehearsal room{Enter}")
    const more = await canvas.findByRole("button", { name: "More for Rehearsal room" })
    await waitFor(async () => expect(screen.queryByRole("dialog")).toBeNull())

    more.focus()
    await userEvent.keyboard("{Enter}")
    await waitFor(async () => expect(screen.getByRole("menuitem", { name: "See its calendar" })).toHaveFocus())
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}")
    const question = within(await screen.findByRole("alertdialog", { name: "Remove Rehearsal room?" }))
    question.getByRole("button", { name: "Remove" }).focus()
    await userEvent.keyboard("{Enter}")
    await waitFor(async () => expect(more).not.toBeInTheDocument())
  }
}
