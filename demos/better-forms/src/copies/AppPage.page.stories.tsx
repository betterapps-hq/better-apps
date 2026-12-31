import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor, within } from "storybook/test"
import { onLaptop, onPhone, onTablet, page, type PageArgs } from "../../.storybook/page"
import { addApp, loseApp, missOne, missSomeOfAll, pauseApp } from "../../test/copies"
import { replyWith } from "../../test/receiver"
import { goTo } from "../../test/samples"

/** An app's page, once something has happened between it and the café. */
const after = (happen: () => ReturnType<typeof addApp>) => async () => {
  const { formId, appId } = await happen()
  return `/forms/${formId}/copies/${appId}`
}

const meta = {
  title: "Pages/Copies of one app",
  ...page,
  args: { who: "Alex", address: after(missOne) }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>
type Play = NonNullable<Story["play"]>

const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))

export const NothingYet: Story = { args: { address: after(() => addApp()) } }

export const OneIsMissing: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("heading", { name: "Café job board couldn’t save it" })).toBeVisible()
  }
}

export const OneIsMissingInTheDark: Story = { ...OneIsMissing, globals: { theme: "dark" } }

export const OneIsMissingOnATablet: Story = { globals: onTablet }

export const OneIsMissingOnASmallLaptop: Story = { ...OneIsMissing, globals: onLaptop }

export const ListOnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("link", { name: /^Red bicycle/ })).toBeVisible()
  }
}

export const CopyOnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("link", { name: /^Red bicycle/ }))
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Red bicycle" })).toHaveFocus())
    await expect(await canvas.findByRole("button", { name: "Send again" })).toBeVisible()
  }
}

export const CopyOnAPhoneInTheDark: Story = { ...CopyOnAPhone, globals: { ...onPhone, theme: "dark" } }

export const ForAllForms: Story = {
  args: { address: after(missSomeOfAll) },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: /^Lotte Visser.*in “Tell me about the next one”/ })
    ).toBeVisible()
  }
}

export const ForAllFormsOnAPhone: Story = { ...ForAllForms, globals: onPhone }

export const ShowsWhatWeSent: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = await canvas.findByRole("button", { name: /^What we sent/ })
    await userEvent.click(button)
    await expect(button).toHaveAttribute("aria-expanded", "true")
    await expect(await canvas.findByText(/"title": "Red bicycle"/)).toBeVisible()
  }
}

export const ArrivesWhenSentAgain: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = await canvas.findByRole("button", { name: "Send again" })
    replyWith(200)
    await userEvent.click(button)
    await expect(await canvas.findByRole("heading", { name: /^It arrived on the \d+th try$/ })).toBeVisible()
    await expect(await canvas.findByText("Just arrived")).toBeVisible()
  }
}

export const Paused: Story = {
  args: { address: after(pauseApp) },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("heading", { name: "6 haven’t arrived" })).toBeVisible()
  }
}

export const PausedInTheDark: Story = { ...Paused, globals: { theme: "dark" } }

export const PausedOnAPhone: Story = { ...Paused, globals: onPhone }

/** The app takes some of what it missed, and is still busy with the rest. */
const turnOn: Play = async ({ canvas, userEvent }) => {
  const button = await canvas.findByRole("button", { name: "Turn it on" })
  let taken = 0
  replyWith(() => {
    taken += 1
    return taken > 2 ? new Promise<number>(() => undefined) : 200
  })
  await userEvent.click(button)
  await expect(await canvas.findByText("It’s on again")).toBeVisible()
  // The app's next run sends them, and the page looks every few seconds.
  void goTo(new Date())
  await expect(await canvas.findByRole("heading", { name: "4 to go" })).toBeVisible()
}

export const TurnedOnAgain: Story = { ...Paused, play: turnOn }

export const TurnedOnAgainOnAPhone: Story = { ...TurnedOnAgain, globals: onPhone }

export const NotThereAnymore: Story = { args: { address: after(loseApp) } }

const openSettings: Play = async ({ canvas, userEvent }) => {
  await canvas.findByRole("heading", { name: "Café job board couldn’t save it" })
  await userEvent.click(canvas.getByRole("button", { name: "Settings" }))
  await expect((await dialog("Café job board settings")).getByLabelText(/^Name/)).toHaveValue("Café job board")
}

export const Settings: Story = { play: openSettings }

export const SettingsInTheDark: Story = { play: openSettings, globals: { theme: "dark" } }

export const MakesANewSecret: Story = {
  play: async (context) => {
    await openSettings(context)
    await context.userEvent.click(screen.getByRole("button", { name: "Make a new one" }))
    await dialog("Make a new secret?")
    await context.userEvent.click(screen.getByRole("button", { name: "Make a new secret" }))
    await expect((await dialog("One more step")).getByText(/^whsec_/)).toBeInTheDocument()
  }
}

export const AsksBeforeItRemovesAnApp: Story = {
  play: async (context) => {
    await openSettings(context)
    await context.userEvent.click(screen.getByRole("button", { name: "Remove" }))
    await expect(await screen.findByText(/No\. 40 won’t be sent again\./)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove it" })).toBeVisible())
  }
}
