let follow: ((address: string) => void) | null = null

/** Hears where the page goes when it leaves with a full load, such as after signing in, until it's told to stop. */
export function onLeave(listener: (address: string) => void): () => void {
  const before = follow
  follow = listener
  return () => {
    follow = before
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
    follow?.(`${pathname}${search}${hash}`)
  })
}
