import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, within } from "storybook/test"
import { ofForm, onComputer, onLaptop, onPhone, onTablet, page, type PageArgs } from "../../.storybook/page"
import { addApp, jobBoard, loseApp, missOne, missSomeOfAll } from "../../test/copies"
import { replyWith } from "../../test/receiver"

/** The page, once something has happened. */
const after = (happen: () => Promise<unknown>) => async () => {
  await happen()
  return ofForm("whats-broken", "copies")()
}

const meta = {
  title: "Pages/Copies",
  ...page,
  args: { who: "Alex", address: ofForm("whats-broken", "copies") }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>
type Play = NonNullable<Story["play"]>

const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))

export const NoAppsYet: Story = {}

export const NoAnswersYet: Story = { args: { address: ofForm("borrow-a-tool", "copies") } }

export const AllArrived: Story = { args: { address: after(() => addApp()) } }

export const OneIsMissing: Story = {
  args: { address: after(missOne) },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("link", { name: /^Café job board.*1 hasn’t arrived/ })).toBeVisible()
  }
}

export const OneIsMissingInTheDark: Story = { ...OneIsMissing, globals: { theme: "dark" } }

export const OneIsMissingOnAPhone: Story = { ...OneIsMissing, globals: onPhone }

export const OneIsMissingOnATablet: Story = { ...OneIsMissing, globals: onTablet }

export const OneIsMissingOnASmallLaptop: Story = { ...OneIsMissing, globals: onLaptop }

export const OneIsMissingOnAComputer: Story = { ...OneIsMissing, globals: onComputer }

/** Two apps, one of which gets the answers to every form. */
export const OneForAllForms: Story = {
  args: {
    address: after(async () => {
      await missSomeOfAll()
      await addApp()
    })
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: /^Repair archive.*All forms.*1 hasn’t arrived/ })
    ).toBeVisible()
  }
}

export const OneForAllFormsOnAPhone: Story = { ...OneForAllForms, globals: onPhone }

export const Paused: Story = { args: { address: after(loseApp) } }

/** Fills in where the job board is, with the keyboard only. */
const fillIn: Play = async ({ canvas, userEvent }) => {
  ;(await canvas.findByRole("button", { name: /^Add an app/ })).focus()
  await userEvent.keyboard("{Enter}")
  const adding = await dialog("Send answers to another app")
  await userEvent.type(adding.getByLabelText(/^Address/), jobBoard.url)
  await userEvent.tab()
  await expect(adding.getByLabelText(/^Name/)).toHaveFocus()
  await userEvent.keyboard(jobBoard.description)
}

const add: Play = async (context) => {
  await fillIn(context)
  await context.userEvent.keyboard("{Enter}")
  await expect((await dialog("One more step")).getByRole("button", { name: "Copy the secret" })).toBeInTheDocument()
}

export const AddsAnApp: Story = { play: fillIn }

export const AddsAnAppInTheDark: Story = { play: fillIn, globals: { theme: "dark" } }

export const AddsAnAppOnAPhone: Story = { play: fillIn, globals: onPhone }

const fillInForAll: Play = async (context) => {
  await fillIn(context)
  const adding = await dialog("Send answers to another app")
  const all = adding.getByRole("button", { name: "All forms" })
  await context.userEvent.click(all)
  await expect(all).toHaveAttribute("aria-pressed", "true")
  await expect(adding.getByRole("checkbox", { name: "A form is deleted" })).not.toBeChecked()
}

export const AddsAnAppForAllForms: Story = { play: fillInForAll }

export const AddsAnAppForAllFormsOnAPhone: Story = { play: fillInForAll, globals: onPhone }

export const SaysWhatIsMissing: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Add an app/ }))
    const adding = await dialog("Send answers to another app")
    await userEvent.click(adding.getByRole("button", { name: "Add the app" }))
    await expect(await adding.findByText("Give the app a name your team knows.")).toBeVisible()
    await expect(adding.getByLabelText(/^Address/)).toHaveFocus()
  }
}

export const AddsAQueue: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Add an app/ }))
    const adding = await dialog("Send answers to another app")
    await userEvent.click(adding.getByRole("button", { name: "Cloudflare queue" }))
    await expect(await adding.findByLabelText(/^API token/)).toBeVisible()
  }
}

export const AddsAQueueOnAPhone: Story = { ...AddsAQueue, globals: onPhone }

export const GivesTheSecret: Story = { play: add }

export const ATestArrives: Story = {
  play: async (context) => {
    await add(context)
    await context.userEvent.click(screen.getByRole("button", { name: "Send a test" }))
    await expect((await dialog("It works")).getByRole("status")).toHaveTextContent("Our test arrived in 0.2 seconds.")
  }
}

const failWith =
  (status: number, words: string): Play =>
  async (context) => {
    replyWith(status)
    await add(context)
    await context.userEvent.click(screen.getByRole("button", { name: "Send a test" }))
    await expect((await dialog("Our test didn’t arrive")).getByRole("alert")).toHaveTextContent(words)
  }

export const ATestFindsNoPage: Story = { play: failWith(404, "Café job board says: page not found") }

export const ATestIsNotLetIn: Story = { play: failWith(401, "Café job board says: not allowed") }

export const ATestIsNotLetInOnAPhone: Story = { ...ATestIsNotLetIn, globals: onPhone }
