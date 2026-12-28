/** Asks before Google Analytics sets cookies, and lets a visitor change the answer from the footer. */
import { countedHost, readChoice, saveChoice, startAnalytics, stopAnalytics, storageKey } from "../lib/analytics.ts"

const banner = document.querySelector<HTMLElement>("#cookie-banner")
const counted = location.hostname === countedHost
let opener: HTMLElement | null = null

function followSavedChoice() {
  if (!banner || !counted) {
    return
  }
  const choice = readChoice()
  if (choice === "accepted") {
    startAnalytics()
  } else {
    stopAnalytics()
  }
  banner.hidden = choice !== undefined
}

followSavedChoice()

// The visitor may answer in another tab, or on a later page before they come back to this one.
window.addEventListener("storage", ({ key }) => {
  if (key === storageKey || key === null) {
    followSavedChoice()
  }
})
window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted) {
    followSavedChoice()
  }
})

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
