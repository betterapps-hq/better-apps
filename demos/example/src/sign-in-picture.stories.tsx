import type { Meta, StoryObj } from "@storybook/react-vite"
import { SignInPicture } from "./sign-in-picture"

const meta = {
  title: "Sign in/Picture",
  component: SignInPicture
} satisfies Meta<typeof SignInPicture>

export default meta
type Story = StoryObj<typeof meta>

export const ApprovedAndPaid: Story = {}
