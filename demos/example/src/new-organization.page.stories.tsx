import type { Meta, StoryObj } from "@storybook/react-vite"
import { eq } from "drizzle-orm"
import { expect } from "storybook/test"
import { page, type PageArgs } from "../.storybook/page"
import { db } from "../test/firstStart"
import { addTo, bookkeeping, studio } from "../test/organizations"
import { joinAs } from "../test/visitor"
import { member } from "./db/auth-schema"

/** Where someone without an organization starts. */
const meta = {
  title: "Pages/New organization",
  ...page,
  args: { who: async () => joinAs("Mary"), at: "/invoices" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const FirstOne: Story = {}

export const StartsEmpty: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("textbox", { name: "Name" }), "Corner Bakery")
    await userEvent.click(canvas.getByRole("button", { name: "Create organization" }))
    expect(await canvas.findByText("No invoices yet")).toBeVisible()
  }
}

export const LeftTheOneThatWasOpen: Story = {
  args: {
    who: async () => {
      const kim = await addTo(bookkeeping, await joinAs("Kim"))
      await addTo(studio, kim)
      await db.delete(member).where(eq(member.organizationId, studio))
      return kim
    }
  }
}
