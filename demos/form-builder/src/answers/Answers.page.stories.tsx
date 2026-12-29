import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import {
  ofForm,
  onComputer,
  onLaptop,
  onPhone,
  onTablet,
  onWideComputer,
  page,
  type PageArgs
} from "../../.storybook/page"
import { missOne } from "../../test/copies"

const meta = {
  title: "Pages/Answers",
  ...page,
  args: { who: "Alex", address: ofForm("whats-broken", "answers") }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const List: Story = {}

export const ListOnAPhone: Story = { globals: onPhone }

export const ListOnATablet: Story = { globals: onTablet }

export const ListOnASmallLaptop: Story = { globals: onLaptop }

/** The bar is fullest here: every tab, their counts and the longest button. */
export const OneIsMissingOnAComputer: Story = {
  args: {
    address: async () => {
      await missOne()
      return ofForm("whats-broken", "answers")()
    }
  },
  globals: onComputer,
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("link", { name: /^Copies.*1 hasn’t arrived/ })).toBeVisible()
    await expect(canvas.getByRole("link", { name: "Download spreadsheet" })).toBeVisible()
  }
}

export const OneIsMissingOnAWideComputer: Story = { ...OneIsMissingOnAComputer, globals: onWideComputer }

export const ListInTheDark: Story = { globals: { theme: "dark" } }

export const Table: Story = { args: { address: ofForm("whats-broken", "answers?view=table") } }

export const Charts: Story = { args: { address: ofForm("whats-broken", "answers?view=charts") } }

export const ChartsOnAPhone: Story = { ...Charts, globals: onPhone }

export const ReadsTheNextOne: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Older answer" }))
    await expect(await canvas.findByRole("article", { name: "Answer 37" })).toBeVisible()
  }
}

export const FindsAnswers: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole("searchbox", { name: "Search answers" }), "lamp")
    await expect(await canvas.findByRole("heading", { name: /^\d+ of 38 answers$/ })).toBeVisible()
  }
}

export const PicksColumns: Story = {
  args: { address: ofForm("whats-broken", "answers?view=table") },
  play: async ({ canvas, userEvent }) => {
    const columns = await canvas.findByRole("button", { name: "Columns" })
    await userEvent.click(columns)
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Your email" }))
    await userEvent.keyboard("{Escape}")
    await expect(await canvas.findByRole("columnheader", { name: "Your email" })).toBeInTheDocument()
    await waitFor(() => expect(columns).toHaveFocus())
  }
}

export const OpensAnAnswerOnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: /^Red bicycle/ }))
    await expect(await canvas.findByRole("heading", { name: "Mei Tanaka" })).toBeVisible()
    await userEvent.click(canvas.getByRole("button", { name: "All answers" }))
    await waitFor(() => expect(canvas.getByRole("link", { name: /^Red bicycle/ })).toHaveFocus())
  }
}

export const NobodyAnsweredYet: Story = { args: { address: ofForm("borrow-a-tool", "answers") } }
