import type { AttachedFile } from "@better-apps/attachments/react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn } from "storybook/test"
import { FileCard } from "./FileCard"

const scales: AttachedFile = {
  id: "scales",
  name: "Scales for week one.pdf",
  contentType: "application/pdf",
  size: 482_300,
  orgId: "hollis",
  owner: null,
  createdBy: "ada",
  status: "ready",
  createdAt: new Date("2027-01-03T17:20:00Z"),
  uploadedAt: new Date("2027-01-03T17:20:04Z"),
  expiresAt: null,
  url: "/api/attachments/files/scales",
  urlExpiresAt: null,
  attachmentId: "1",
  position: 0,
  attachedBy: "ada",
  attachedAt: new Date("2027-01-03T17:20:05Z")
}

const meta = {
  title: "Files/File",
  component: FileCard,
  args: { file: scales }
} satisfies Meta<typeof FileCard>

export default meta
type Story = StoryObj<typeof meta>

export const ToDownload: Story = {}

export const FromAHost: Story = { args: { from: "Ada" } }

export const WithALongName: Story = {
  args: {
    file: {
      ...scales,
      name: "Sight reading and ear training for the first six weeks, revised after the winter concert.pdf"
    }
  }
}

export const NotConfirmedYet: Story = {
  args: { file: { ...scales, status: "pending", uploadedAt: null, url: null } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Download Scales for week one.pdf" })).toBeDisabled()
  }
}

export const IsTakenOff: Story = {
  args: { onRemove: fn() },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Remove Scales for week one.pdf" }))
    await expect(args.onRemove).toHaveBeenCalledOnce()
  }
}
