/** Asks before Google Analytics sets cookies, and lets a visitor change the answer from the footer. */
import { countedHost, readChoice, saveChoice, startAnalytics, stopAnalytics } from "../lib/analytics.ts"

const banner = document.querySelector<HTMLElement>("#cookie-banner")
const counted = location.hostname === countedHost
let opener: HTMLElement | null = null

if (banner && counted) {
  const choice = readChoice()
  if (choice === "accepted") {
    startAnalytics()
  }
  banner.hidden = choice !== undefined
}

document.addEventListener("click", (event) => {
  if (!banner || !(event.target instanceof Element)) {
    return
  }

  const settings = event.target.closest<HTMLElement>("[data-cookie-settings]")
  if (settings) {
    opener = settings
    banner.hidden = false
    banner.focus()
    return
  }

  const button = event.target.closest<HTMLElement>("[data-cookies]")
  if (!button) {
    return
  }
  const accepted = button.dataset.cookies === "accepted"
  saveChoice(accepted ? "accepted" : "declined")
  if (!accepted) {
    stopAnalytics()
  } else if (counted) {
    startAnalytics()
  }
  banner.hidden = true
  opener?.focus()
  opener = null
})
