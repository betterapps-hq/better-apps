import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { page, type PageArgs } from "../../.storybook/page"
import { labelled } from "../../test/labelled"
import { currentVisit } from "../../test/visit"
import { demoPassword } from "../demo/demoPeople"

const meta = { title: "Pages/Accounts", ...page, args: { who: null, open: () => "/sign-in" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const SignIn: Story = {}

export const SignInToTheDemo: Story = { args: { isDemo: true } }

export const SignUp: Story = { args: { open: () => "/sign-up" } }

export const NameTheOrganization: Story = { args: { who: "noor", open: () => "/sign-up" } }

export const SignsInOnTheSecondTry: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(labelled("Email")), "grace@example.com")
    const password = canvas.getByLabelText(labelled("Password"))
    await userEvent.type(password, "a wrong password{Enter}")
    await expect(await canvas.findByRole("alert")).toHaveTextContent("Invalid email or password")

    await userEvent.clear(password)
    await userEvent.type(password, `${demoPassword}{Enter}`)
    await waitFor(() => expect(currentVisit().wentTo).toEqual([`${window.location.origin}/`]))
  }
}

export const PicksTheDarkAppearance: Story = {
  args: { who: "ada", open: () => "/links" },
  play: async ({ canvas, userEvent }) => {
    const menu = await canvas.findByRole("button", { name: /^Account: Ada Lovelace/ })
    menu.focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Dark" }))
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(menu).toHaveFocus())
  }
}
