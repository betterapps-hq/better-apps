/** Lets a visitor pause every moving picture, and remembers the choice on the next page. */
const key = "motion"

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-motion-toggle]")) {
  button.hidden = false
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element) || !event.target.closest("[data-motion-toggle]")) {
    return
  }
  const root = document.documentElement
  if (root.dataset.motion === "paused") {
    delete root.dataset.motion
    localStorage.removeItem(key)
  } else {
    root.dataset.motion = "paused"
    localStorage.setItem(key, "paused")
  }
})
