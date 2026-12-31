import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fireEvent, screen, waitFor, within } from "storybook/test"
import { api } from "../.storybook/network"
import { addFiles, picture, textFile } from "../.storybook/samples"
import { section, seenBy } from "../.storybook/section"
import { hold } from "../test/network"
import { FilesPanel } from "./invoice-files"

const seenByAlan = (before?: () => Promise<void>) => seenBy({ who: "alan", on: "/invoices/inv-1013", before })

const meta = {
  title: "Invoice/Files",
  component: FilesPanel,
  ...section,
  parameters: seenByAlan(),
  args: { invoiceId: "inv-1013" }
} satisfies Meta<typeof FilesPanel>

export default meta
type Story = StoryObj<typeof meta>
type Play = Parameters<NonNullable<Story["play"]>>[0]

const threeFiles = seenByAlan(async () =>
  addFiles("inv-1013", textFile("quote.txt"), await picture("shop front.png", "#3b6f8f"), textFile("hours.txt"))
)

/** The names of the files on the invoice, in order. */
const names = ({ canvas }: Pick<Play, "canvas">) =>
  within(canvas.getByRole("list", { name: "Files on this invoice" }))
    .getAllByRole("link")
    .map((link) => link.textContent.replace(", opens in a new tab", ""))

/** Picks files in the window that Add files opens. */
async function pick({ canvas, canvasElement, userEvent }: Play, ...files: File[]) {
  await canvas.findByRole("button", { name: /^Add files/ })
  await userEvent.upload(canvasElement.querySelector<HTMLInputElement>("input[type=file]")!, files)
}

export const NoFiles: Story = {}

export const TextAndPictures: Story = {
  parameters: threeFiles,
  play: async (context) => {
    await waitFor(() => expect(names(context)).toEqual(["quote.txt", "shop front.png", "hours.txt"]))
    const thumbnail = context.canvasElement.querySelector<HTMLImageElement>(".file-card img")!
    await waitFor(() => expect(thumbnail.naturalWidth).toBe(320))
  }
}

export const Full: Story = {
  parameters: seenByAlan(async () =>
    addFiles("inv-1013", ...Array.from({ length: 10 }, (_, index) => textFile(`week ${index + 1}.txt`)))
  )
}

export const DidNotLoad: Story = {
  beforeEach: () => void api.get("*/api/apps/attachments", { status: 503 })
}

export const StopsAnUpload: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const upload = hold("PUT", /\/content$/)
    await pick(context, textFile("quote.txt"))
    expect(await canvas.findByRole("progressbar", { name: "Uploading quote.txt" })).toBeVisible()
    await waitFor(() => expect(upload.count).toBe(1))

    await userEvent.click(canvas.getByRole("button", { name: "Stop uploading quote.txt" }))
    // The worker between a story and its server doesn't pass on that the page gave up.
    upload.fail()
    await waitFor(() => expect(canvas.queryByRole("list", { name: "Uploads" })).toBeNull())
    await waitFor(() => expect(canvas.getByRole("button", { name: /^Add files/ })).toHaveFocus())
  }
}

export const UploadsAgainAfterAFailure: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const full = { error: { code: "TOO_MANY_FILES", message: "This holds up to 1 file" } }
    api.post("*/api/apps/attachments/files", { status: 409, data: full })
    await pick(context, textFile("quote.txt"))
    expect(await canvas.findByText("quote.txt couldn’t upload. This holds up to 1 file.")).toBeVisible()

    api.reset()
    await userEvent.click(canvas.getByRole("button", { name: "Try uploading quote.txt again" }))
    await waitFor(() => expect(names(context)).toEqual(["quote.txt"]))
    await waitFor(() => expect(canvas.queryByRole("list", { name: "Uploads" })).toBeNull())
  }
}

export const RefusesADroppedArchive: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context
    const area = await canvas.findByRole("button", { name: /^Add files/ })
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(["PK"], "photos.zip", { type: "application/zip" }))
    dataTransfer.items.add(textFile("quote.txt"))
    const send = (kind: "dragover" | "drop") =>
      fireEvent(area, new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer }))
    send("dragover")
    await waitFor(() => expect(area).toHaveTextContent("Drop to add"))
    send("drop")
    expect(await canvas.findByText(/^photos\.zip couldn’t upload\./)).toBeVisible()
    await waitFor(() => expect(names(context)).toEqual(["quote.txt"]))

    await userEvent.click(canvas.getByRole("button", { name: "Dismiss photos.zip" }))
    await waitFor(() => expect(canvas.queryByRole("list", { name: "Uploads" })).toBeNull())
  }
}

export const MovesAFileDown: Story = {
  parameters: threeFiles,
  play: async (context) => {
    const { canvas, userEvent } = context
    const more = await canvas.findByRole("button", { name: "More for quote.txt" })
    more.focus()
    await userEvent.keyboard("{Enter}")
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move down" }))

    await waitFor(() => expect(names(context)).toEqual(["shop front.png", "quote.txt", "hours.txt"]))
    await waitFor(() => expect(canvas.getByRole("button", { name: "More for quote.txt" })).toHaveFocus())
  }
}

export const DeletesAFile: Story = {
  parameters: threeFiles,
  play: async (context) => {
    const { canvas, userEvent } = context
    const askToDelete = async () => {
      await userEvent.click(await canvas.findByRole("button", { name: "More for hours.txt" }))
      await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }))
      return within(await screen.findByRole("dialog", { name: "Delete hours.txt?" }))
    }
    await askToDelete()
    await userEvent.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(canvas.getByRole("button", { name: "More for hours.txt" })).toHaveFocus())

    await userEvent.click((await askToDelete()).getByRole("button", { name: "Delete file" }))
    await waitFor(() => expect(names(context)).toEqual(["quote.txt", "shop front.png"]))
    await waitFor(() => expect(canvas.getByRole("button", { name: /^Add files/ })).toHaveFocus())
  }
}
