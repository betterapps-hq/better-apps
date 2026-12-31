// Files that people pick from their computer.
import { press, user } from "./page"

const file = (name: string, type: string, size = 2048) => new File([new Uint8Array(size)], name, { type })

export const pdf = (name: string, size?: number) => file(name, "application/pdf", size)
export const program = (name: string) => file(name, "application/x-msdownload")

/** Presses a button that asks for files, and picks some. */
export async function addFiles(button: string, ...files: File[]) {
  // The browser's own window for picking files isn't on the page, only the input that opens it.
  const inputs: HTMLInputElement[] = []
  const { click } = HTMLInputElement.prototype
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (this.type === "file") {
      inputs.push(this)
    } else {
      click.call(this)
    }
  }
  try {
    await press(button)
  } finally {
    HTMLInputElement.prototype.click = click
  }
  const [input] = inputs
  if (!input) {
    throw new Error(`“${button}” didn’t ask for files.`)
  }
  await user.upload(input, files)
  return { accepted: input.accept }
}
export const photo = (name: string, size?: number) => file(name, "image/png", size)
