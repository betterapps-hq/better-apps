import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, screen, waitFor } from "storybook/test"
import { onPhone, page, type PageArgs } from "../../.storybook/page"
import { answer } from "../../test/answer"
import { sampleForm } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { sendAnswer } from "../server/responses.server"

const meta = {
  title: "Pages/Public form",
  ...page,
  args: { address: "/f/harbor-repair/whats-broken" }
} satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const OnAPhone: Story = { globals: onPhone }

export const OnAComputer: Story = {}

export const InTheDark: Story = { globals: { ...onPhone, theme: "dark" } }

export const InItsBrandsColor: Story = { args: { address: "/f/dockside-choir/come-and-sing" }, globals: onPhone }

export const GoesToWhatIsMissing: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Send" }))
    await expect(await canvas.findByText("3 things to fix before it’s sent")).toBeVisible()
    await waitFor(() => expect(canvas.getByLabelText(/^What are you bringing\?/)).toHaveFocus())
  }
}

export const TakesAnAnswer: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText(/^What are you bringing\?/), "A toaster")
    await userEvent.click(canvas.getByRole("radio", { name: "Kitchen" }))
    await userEvent.click(canvas.getByRole("radio", { name: "4 of 5" }))
    await userEvent.type(canvas.getByLabelText(/^Your name/), "Sam Okafor")
    await userEvent.type(canvas.getByLabelText(/^Your email/), "sam@example.com")
    await userEvent.click(canvas.getByRole("button", { name: "Send" }))
    await expect(await canvas.findByRole("heading", { name: "Thank you, Sam" })).toBeVisible()
  }
}

export const PicksAnswersWithTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const kitchen = await canvas.findByRole("radio", { name: "Kitchen" })
    await userEvent.click(canvas.getByLabelText(/^What are you bringing\?/))
    await userEvent.tab()
    await expect(kitchen).toHaveFocus()
    await userEvent.keyboard("{ArrowDown}{ArrowUp}")
    await expect(kitchen).toBeChecked()
  }
}

export const PicksADay: Story = {
  args: { address: "/f/harbor-repair/volunteer" },
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    const saturday = await canvas.findByRole("checkbox", { name: "January 16" })
    await userEvent.click(saturday)
    await expect(saturday).toBeChecked()
  }
}

/** Sends an answer, and opens it with its private link. */
async function openOwn(): Promise<string> {
  const { id: formId, versionId } = await sampleForm("whats-broken")
  await answer("/api/auth/sign-in/anonymous", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  })
  const result = await sendAnswer(
    {
      formId,
      versionId: versionId!,
      responseId: crypto.randomUUID(),
      values: {
        q_thing: ["A toaster"],
        q_kind: ["o_kitchen"],
        q_name: ["Sam Okafor"],
        q_email: ["sam@example.com"]
      },
      via: null
    },
    getRequest()
  )
  const link = result.state === "sent" && result.changeUrl
  const opened = await answer(link || "/")
  return opened.headers.get("location") ?? "/"
}

export const ChangesAnAnswer: Story = {
  args: { address: openOwn },
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    const thing = await canvas.findByLabelText(/^What are you bringing\?/)
    await expect(thing).toHaveValue("A toaster")
    await userEvent.type(thing, " and a kettle")
    await userEvent.click(canvas.getByRole("button", { name: "Save changes" }))
    await expect(await canvas.findByRole("heading", { name: "Your changes are saved" })).toBeVisible()
  }
}

export const Closed: Story = { args: { address: "/f/harbor-repair/how-did-it-go" }, globals: onPhone }

export const DeadLink: Story = { args: { address: "/s/nope" }, globals: onPhone }

export const NoFormHere: Story = { args: { address: "/f/harbor-repair/nope" } }

export const SaysWhyAPhotoIsNotAdded: Story = {
  globals: onPhone,
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole("button", { name: /^Add a photo/ })
    const file = new File(["A manual"], "manual.pdf", { type: "application/pdf" })
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!
    // Dropping a file isn't held back by what the button asks for.
    input.accept = ""
    await userEvent.upload(input, file)
    await expect(await screen.findByText("This one isn’t a photo. Choose a photo.")).toBeVisible()
  }
}
