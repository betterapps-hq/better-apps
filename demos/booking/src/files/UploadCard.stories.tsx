import type { Upload } from "@better-apps/attachments/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { BetterAppsClientError } from "better-apps/client"
import { expect, fn } from "storybook/test"
import { UploadCard } from "./UploadCard"

const recording: Upload = {
  id: "recording",
  name: "Winter concert.mp3",
  contentType: "audio/mpeg",
  size: 8_400_000,
  loaded: 3_150_000,
  state: "uploading",
  error: null,
  file: null,
  target: { subjectType: "schedulingSeries", subjectId: "guitar" }
}

const refused = (code: string, status: number, message: string): Upload => ({
  ...recording,
  loaded: 0,
  state: "error",
  error: new BetterAppsClientError(code, message, { status })
})

const meta = {
  title: "Files/Upload",
  component: UploadCard,
  args: { upload: recording, onRemove: fn() }
} satisfies Meta<typeof UploadCard>

export default meta
type Story = StoryObj<typeof meta>

export const OnItsWay: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Stop uploading Winter concert.mp3" }))
    await expect(args.onRemove).toHaveBeenCalledOnce()
  }
}

export const Done: Story = { args: { upload: { ...recording, loaded: 8_400_000, state: "done" } } }

export const TooLarge: Story = {
  args: { upload: { ...refused("PAYLOAD_TOO_LARGE", 413, "Too many bytes."), size: 48_000_000 } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent("Files can be up to 10MB.")
  }
}

export const OfAKindThatIsNotTaken: Story = {
  args: { upload: { ...refused("INVALID_INPUT", 400, "Not an allowed type."), name: "Practice app.exe" } }
}

export const ConnectionLost: Story = {
  args: { upload: { ...recording, state: "error", error: new Error("The connection was lost. Add the file again.") } }
}
