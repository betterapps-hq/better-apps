import type { Meta, StoryObj } from "@storybook/react-vite"
import { page, type PageArgs } from "../../.storybook/page"

const meta = { title: "Pages/Domains", ...page, args: { who: "ada", open: () => "/domains" } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<typeof meta>

export const NoDomains: Story = {}
