/** Stop reporting someone as present when the tab is hidden or idle for five minutes. */
export function watchActivity(tab: Document | EventTarget, share: (away: boolean) => void) {
  const events = ["visibilitychange", "keydown", "pointerdown", "pointermove", "input"]
  let away: boolean | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function report(value: boolean) {
    if (away !== value) {
      away = value
      share(value)
    }
  }
  function active() {
    clearTimeout(timer)
    const hidden = "visibilityState" in tab && tab.visibilityState === "hidden"
    report(hidden)
    if (!hidden) {
      timer = setTimeout(() => report(true), 300000)
    }
  }
  active()
  for (const event of events) {
    tab.addEventListener(event, active)
  }
  return () => {
    clearTimeout(timer)
    for (const event of events) {
      tab.removeEventListener(event, active)
    }
  }
}
