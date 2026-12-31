import type { Meta, StoryObj } from "@storybook/react-vite"
import { HostNames } from "./HostNames"

const ada = { userId: "ada", name: "Ada Lovelace" }
const grace = { userId: "grace", name: "Grace Hopper" }
const katherine = { userId: "katherine", name: "Katherine Johnson" }

const meta = {
  title: "Components/Host names",
  component: HostNames,
  args: { hosts: [ada] }
} satisfies Meta<typeof HostNames>

export default meta
type Story = StoryObj<typeof meta>

export const One: Story = {}

export const TwoTogether: Story = { args: { hosts: [ada, grace] } }

export const ThreeTogether: Story = { args: { hosts: [ada, grace, katherine] } }

export const TakingTurns: Story = { args: { hosts: [ada, grace, katherine], method: "maxFairness" } }

export const SomeoneWhoLeft: Story = { args: { hosts: [{ userId: "alan", name: null }] } }
