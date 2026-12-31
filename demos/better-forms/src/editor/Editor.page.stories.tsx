import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, userEvent as anyPointer, waitFor, within } from "storybook/test"
import { ofForm, onLaptop, onPhone, onTablet, page, type PageArgs } from "../../.storybook/page"

const meta = {
  title: "Pages/Editor",
  ...page,
  args: { who: "Alex", address: ofForm("whats-broken", "questions") }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAComputer: Story = {}

export const OnAPhone: Story = { globals: onPhone }

export const OnATablet: Story = { globals: onTablet }

export const OnASmallLaptop: Story = { globals: onLaptop }

export const SaysOnAPhoneWhatIsNotSaved: Story = {
  globals: onPhone,
  args: { answerFirst: ({ method }) => (method === "POST" ? new Response("Not now.", { status: 503 }) : undefined) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("The form’s name"), "!")
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeVisible()
  }
}

export const InTheDark: Story = { globals: { theme: "dark" } }

export const OneQuestionOpen: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^What kind of thing is it\?/ }))
    // On a phone the question gets the whole screen, outside of the page.
    await waitFor(() => expect(screen.getByLabelText("Question")).toHaveFocus())
    await expect(screen.getByLabelText("Option 1")).toHaveValue("Kitchen")
  }
}

export const OneQuestionOpenOnAPhone: Story = { ...OneQuestionOpen, globals: onPhone }

export const GuessesTheKind: Story = {
  args: { address: ofForm("volunteer", "questions") },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Add a question" }))
    await userEvent.type(await canvas.findByLabelText("Question"), "How many people come?")
    await expect(await canvas.findByText(/^This looks like a number/)).toBeVisible()
  }
}

export const AddsAQuestionOnAPhone: Story = {
  args: { address: ofForm("volunteer", "questions") },
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Add a question" }))
    const sheet = within(await screen.findByRole("dialog", { name: "Add a question" }))
    await userEvent.type(sheet.getByLabelText("Question"), "How old are you?")
    await userEvent.click(sheet.getByRole("button", { name: "Add the question" }))
    await expect(await canvas.findByRole("button", { name: /^How old are you\?/ })).toBeVisible()
  }
}

/** Drags a question's handle down past the one below it, as a mouse does. */
export const MovesAQuestion: Story = {
  play: async ({ canvas }) => {
    // What's dragged lets the pointer through, so the check that it can be pressed has to be off.
    const mouse = anyPointer.setup({ pointerEventsCheck: 0 })
    const [first, second] = await canvas.findAllByRole("button", { name: /^Move .*, with the arrow keys$/ })
    const from = first!.getBoundingClientRect()
    const to = second!.getBoundingClientRect()
    const at = ({ x, y, width, height }: DOMRect, down = 0) => ({
      clientX: x + width / 2,
      clientY: y + height / 2 + down
    })
    await mouse.pointer([
      { keys: "[MouseLeft>]", target: first!, coords: at(from) },
      { coords: at(from, 12) },
      { coords: at(to, 4) },
      { coords: at(to, 12) }
    ])
    await waitFor(() => expect(canvas.getAllByText("What are you bringing?").length).toBeGreaterThan(0))
    await mouse.pointer([{ keys: "[/MouseLeft]", coords: at(to, 12) }])
    await expect(
      await canvas.findByRole("button", { name: "Move What are you bringing?, 2 of 8, with the arrow keys" })
    ).toBeVisible()
  }
}

export const CoverAndColor: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Cover/ }))
    const green = await screen.findByRole("radio", { name: /^Green/ })
    await userEvent.click(green)
    await expect(green).toBeChecked()
  }
}

export const ThankYouPage: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: /^Thank-you page/ }))
    const title = await canvas.findByLabelText("Title of the thank-you page")
    await waitFor(() => expect(title).toHaveFocus())
  }
}

export const PublishesChanges: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Publish 2 changes" }))
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }))
    await expect(await screen.findByText("Published. People see it now.")).toBeVisible()
  }
}

export const SeenOnAPhone: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "More for What’s broken?" }))
    await userEvent.click(await screen.findByRole("menuitem", { name: "See it with your changes" }))
    await expect(await screen.findByRole("dialog")).toBeVisible()
  }
}
