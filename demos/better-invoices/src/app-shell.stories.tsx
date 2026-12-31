import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { page, type PageArgs } from "../.storybook/page"
import { visitorOf } from "../test/steps"

/** What's around every page, here around the notes. */
const meta = {
  title: "Pages/Around a page",
  ...page,
  args: { who: "ada", at: "/notes" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

const account = { name: "Account: Ada Lovelace Owner" }

export const ForAVisitor: Story = {
  args: { who: async () => visitorOf("inv-1013", "view"), at: "/invoices/inv-1013" }
}

export const FoldsTheSidebar: Story = {
  play: async ({ canvas, userEvent }) => {
    expect(await canvas.findByText("Owner")).toBeVisible()
    await userEvent.click(canvas.getAllByRole("button", { name: "Toggle Sidebar" })[0]!)
    const menu = canvas.getByRole("button", account)
    await waitFor(() => expect(menu.offsetWidth).toBeLessThan(50))
    // What isn't in sight anymore still says what each button is.
    expect(canvas.getByRole("button", { name: "Organization: Better Apps Studio Better Invoices" })).toBeVisible()
    expect(canvas.getByRole("link", { name: "Notes" })).toBeVisible()
  }
}

export const TurnsDark: Story = {
  play: async ({ canvas, userEvent }) => {
    const menu = await canvas.findByRole("button", account)
    menu.focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Dark" }))
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))

    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(menu).toHaveFocus())
  }
}

export const SignsOutAfterAFailure: Story = {
  play: async ({ canvas, userEvent }) => {
    const signOut = async () => {
      await userEvent.click(await canvas.findByRole("button", account))
      await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }))
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    }
    api.post("*/api/auth/sign-out", { status: 503 })
    await signOut()
    const messages = within(canvas.getByRole("region", { name: "Messages" }))
    expect(await messages.findByText("Sign-out failed")).toBeVisible()

    api.reset()
    await signOut()
    expect(await canvas.findByRole("heading", { name: "Sign in to Better Invoices" })).toBeVisible()
  }
}
