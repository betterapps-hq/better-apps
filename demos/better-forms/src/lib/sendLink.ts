import { copyText } from "./copyText"

/** Opens the phone's own way to send a link, or copies it where there's none. */
export async function sendLink(url: string, title: string): Promise<void> {
  if (typeof navigator.share !== "function") {
    await copyText(url, "Link")
    return
  }
  try {
    await navigator.share({ title, url })
  } catch (error) {
    // Closing it without sending is no mistake.
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      await copyText(url, "Link")
    }
  }
}
