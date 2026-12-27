import { windowOf } from "../test/window"

let follow: ((address: string) => void) | null = null

/** Hears where the page goes when it leaves with a full load, such as after signing in. */
export function onLeave(listener: (address: string) => void): () => void {
  follow = listener
  return () => {
    follow = null
  }
}

/** Keeps a story's window in Storybook when its page leaves. */
export function stayHere(): void {
  window.navigation.addEventListener("navigate", (event) => {
    const { sameDocument, url } = event.destination
    if (sameDocument || event.navigationType === "reload" || !event.cancelable) {
      return
    }
    event.preventDefault()
    const { pathname, search, hash } = new URL(url)
    const address = `${pathname}${search}${hash}`
    windowOf().wentTo.push(address)
    follow?.(address)
  })
}
