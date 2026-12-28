import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Start",
  ...page,
  args: { address: "/sign-in" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const SignIn: Story = {}

export const SignInOnAPhone: Story = { globals: onPhone }

export const SignInInTheDark: Story = { globals: { theme: "dark" } }

export const SaysWhatIsMissing: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(canvas.getByLabelText(/^Email/)).toHaveFocus())
    await expect(canvas.getByLabelText(/^Email/)).toBeInvalid()
  }
}

export const CreateAnAccount: Story = { args: { address: "/sign-up" } }

export const CreateAnAccountOnAPhone: Story = { args: { address: "/sign-up" }, globals: onPhone }

export const MakesAnAccount: Story = {
  args: { address: "/sign-up" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(/^Your name/), "Robin Vale")
    await userEvent.type(canvas.getByLabelText(/^Email/), "robin@example.com")
    await userEvent.type(canvas.getByLabelText(/^Password/), "a long enough password")
    await userEvent.click(canvas.getByRole("button", { name: "Create account" }))
    await expect(await canvas.findByRole("heading", { name: "Who are your forms from?" })).toBeVisible()
  }
}

export const Terms: Story = { args: { address: "/terms" } }

export const Privacy: Story = { args: { address: "/privacy" }, globals: onPhone }

export const NothingHere: Story = { args: { address: "/nothing/here" } }
