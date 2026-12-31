// What a page has around it when it's opened in a test: the site's answers, and what happy-dom leaves out of a browser.
import { vi } from "vite-plus/test"
import { installLayout } from "./layout"
import { answer } from "./site"
import { windowOf } from "./window"
import { createWebSocket } from "./workers/sockets"

vi.stubGlobal("fetch", async (address: string | URL | Request, init?: RequestInit) =>
  windowOf().browser.fetch(address, init)
)
// Whoever connects brings a ticket, so it doesn't matter whose browser it is.
vi.stubGlobal("WebSocket", createWebSocket(answer))
// The router reads which host it's on from this, and happy-dom doesn't have it.
vi.stubGlobal("origin", window.location.origin)
// A test's window stays where it is, and says where it would have gone.
const goTo = (address: string | URL) => void windowOf().wentTo.push(String(address))
const { location } = window
Object.defineProperties(location, {
  assign: { value: goTo },
  replace: { value: goTo },
  href: { get: () => `${location.origin}${location.pathname}${location.search}${location.hash}`, set: goTo }
})
// React also waits for the fonts it asks for ahead of time, which happy-dom says nothing about.
new MutationObserver((changes) => {
  for (const added of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
    if (added instanceof HTMLLinkElement && added.rel === "preload") {
      added.dispatchEvent(new Event("load"))
    }
  }
}).observe(document, { childList: true, subtree: true })
installLayout()
// The styles aren't loaded, and these two decide which words are on a phone and which aren't.
const styles = new CSSStyleSheet()
styles.replaceSync(`
  .on-phone { display: none }
  @media (max-width: 40rem) { .on-phone { display: inline } .on-desktop { display: none } }
`)
document.adoptedStyleSheets = [styles]
