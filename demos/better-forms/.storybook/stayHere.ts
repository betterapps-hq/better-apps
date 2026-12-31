import { currentBrowser } from "../test/browser"

/** Keeps a story's window where it is when its page leaves with a full load, and notes where it would have gone. */
export function stayHere(): void {
  window.navigation.addEventListener("navigate", (event) => {
    const { sameDocument, url } = event.destination
    if (!sameDocument && event.navigationType !== "reload") {
      event.preventDefault()
      currentBrowser().wentTo.push(url)
    }
  })
}
