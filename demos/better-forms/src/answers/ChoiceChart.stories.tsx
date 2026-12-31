import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { newQuestion } from "../questions/question"
import { ChoiceChart } from "./ChoiceChart"

const option = (id: string, label: string, icon: string | null = null) => ({ id: `o_${id}`, label, icon })
const kinds = [option("kitchen", "Kitchen", "kitchen"), option("lamp", "Lamp or light"), option("bike", "Bike")]

const meta = {
  title: "Answers/Choice chart",
  component: ChoiceChart,
  args: {
    question: newQuestion({ kind: "oneChoice", title: "What kind of thing is it?", options: kinds }),
    counts: { o_kitchen: 9, o_lamp: 14 }
  }
} satisfies Meta<typeof ChoiceChart>

export default meta
type Story = StoryObj<typeof meta>

/** The most picked one is on top, and one nobody picked is there too. */
export const MostFirst: Story = {
  play: async ({ canvas }) => {
    const rows = canvas.getAllByRole("listitem").map((row) => row.textContent)
    await expect(rows[0]).toContain("Lamp or light")
    await expect(rows[2]).toContain("Bike")
  }
}

const cities = ["Bath", "Bristol", "Cardiff", "Exeter", "Gloucester", "Newport", "Plymouth", "Swindon", "Taunton"]

export const LongList: Story = {
  args: {
    question: newQuestion({
      kind: "dropdown",
      title: "Your city",
      options: cities.map((city, at) => option(String(at), city))
    }),
    counts: { o_1: 21, o_2: 13, o_7: 4 }
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(8)
    await userEvent.click(canvas.getByRole("button", { name: "Show all 9" }))
    await expect(canvas.getAllByRole("listitem")).toHaveLength(9)
  }
}
