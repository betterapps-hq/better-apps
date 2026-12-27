import { schedulingSubjectTypes } from "@better-apps/scheduling"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, within } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { fillWeek } from "../../test/samples"

const meta = {
  title: "Pages/Links",
  ...page,
  args: {
    who: "ada",
    open: async (studio) => {
      const { piano, seriesId } = await fillWeek(studio)
      const { create, update } = studio.app.api.shortLinks
      for (const [code, sharedOn, target, enabled] of [
        ["guitar", "Library poster", { subjectType: schedulingSubjectTypes.series, subjectId: seriesId }, true],
        ["piano", "School newsletter", { subjectType: schedulingSubjectTypes.eventType, subjectId: piano }, true],
        ["summer", "Window display", { subjectType: schedulingSubjectTypes.eventType, subjectId: piano }, false]
      ] as const) {
        const { link } = await create({ code, target, owner: "org", metadata: { sharedOn } }, studio.as("ada"))
        await update({ linkId: link.id, enabled }, studio.as("ada"))
      }
      return "/links"
    }
  }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const SharedInThreePlaces: Story = {}

export const OnASmallLaptop: Story = { globals: { viewport: { value: "smallLaptop" } } }

export const NoLinks: Story = { args: { open: () => "/links" } }

export const TakesAnotherAddressWhenOneIsTaken: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText("Library poster")
    await userEvent.click(canvas.getByRole("button", { name: "New link" }))
    const dialog = within(await screen.findByRole("dialog", { name: "New link" }))
    await userEvent.type(dialog.getByLabelText("Shared on"), "Café flyers")
    const address = dialog.getByLabelText("Address")
    await userEvent.type(address, "guitar")
    await userEvent.click(dialog.getByRole("button", { name: "Create link" }))
    await expect(await dialog.findByRole("alert")).toBeVisible()
    await expect(dialog.getByLabelText("Shared on")).toHaveValue("Café flyers")

    await userEvent.type(address, "-club")
    await userEvent.click(dialog.getByRole("button", { name: "Create link" }))
    await expect(await canvas.findByText("Café flyers")).toBeVisible()
  }
}
