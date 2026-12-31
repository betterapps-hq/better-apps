// The browser window that the open page is in: whose it is, and where it was sent.
import { Browser } from "./browser"
import { pass } from "./clock"
import { network } from "./workers/sockets"

interface OpenWindow {
  browser: Browser
  /** The addresses the page left for with a full load, such as after signing in. */
  wentTo: string[]
}

let current: OpenWindow = { browser: new Browser(), wentTo: [] }

export const openWindow = (browser: Browser) => {
  whenOver(() => browser.cookies.clear())
  current = { browser, wentTo: [] }
  return current
}

export const windowOf = () => current

const leaving = new Set<() => void>()

/** Has something end with the test or story, such as a page or someone's tab. */
export const whenOver = (leave: () => void) => void leaving.add(leave)

/** Ends everything that was open. */
export async function closeEverything(): Promise<void> {
  if (leaving.size === 0) {
    return
  }
  for (const leave of leaving) {
    leave()
  }
  leaving.clear()
  // A page that was left with words nobody has yet keeps trying to send them. Everyone is signed out by now, so it's
  // refused, and what comes next starts with nothing on its way.
  network.putTheCableBack()
  network.closeConnections()
  await pass(20_000)
}
