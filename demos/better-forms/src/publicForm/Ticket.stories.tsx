import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { newQuestion } from "../questions/question"
import { Ticket } from "./Ticket"

const picture = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><path fill="#ffe46b" d="M0 0h80v80H0z"/></svg>`
)}`

const meta = {
  title: "Public form/Ticket",
  component: Ticket,
  args: {
    number: 38,
    note: "What’s broken?",
    content: {
      questions: [
        newQuestion({ id: "q_thing", title: "What are you bringing?" }),
        newQuestion({ id: "q_rating", kind: "rating", title: "How much would you miss it?", shape: "hearts" }),
        newQuestion({ id: "q_photo", kind: "file", title: "Add a photo", accepts: "anything" }),
        newQuestion({ id: "q_name", title: "Your name" }),
        newQuestion({ id: "q_email", kind: "email", title: "Your email" })
      ]
    },
    answers: {
      q_thing: [{ value: "Red bicycle", words: "Red bicycle" }],
      q_rating: [{ value: "4", words: "4 of 5" }],
      q_photo: [
        { value: "photo", words: "bicycle.svg" },
        { value: "manual", words: "manual.pdf" }
      ],
      q_name: [{ value: "Mei Tanaka", words: "Mei Tanaka" }]
    },
    files: {
      photo: { id: "photo", name: "bicycle.svg", contentType: "image/svg+xml", size: 120, url: picture },
      manual: { id: "manual", name: "manual.pdf", contentType: "application/pdf", size: 48_000, url: "#manual" }
    }
  }
} satisfies Meta<typeof Ticket>

export default meta
type Story = StoryObj<typeof meta>

export const WithAPhotoAndAFile: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("4 of 5 hearts")).toBeInTheDocument()
    await expect(canvas.getByRole("link", { name: /^manual\.pdf/ })).toHaveAttribute("target", "_blank")
  }
}

export const WithATallPhoto: Story = { args: { isTall: true } }

export const WithWhatItWasBefore: Story = {
  args: { before: { q_name: <p className="muted small">Before 9:12 it was “Mei”</p> } }
}
