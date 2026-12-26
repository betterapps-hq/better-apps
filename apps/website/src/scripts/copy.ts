/** Copies a button's `data-copy` text, and says so in place and to screen readers. */
const messages = document.createElement("div")
messages.className = "visually-hidden"
messages.setAttribute("role", "status")
document.body.append(messages)

document.addEventListener("click", async (event) => {
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-copy]") : null
  if (!button) {
    return
  }
  try {
    await navigator.clipboard.writeText(button.dataset.copy ?? "")
    button.dataset.copied = ""
    messages.textContent = "Copied"
  } catch {
    messages.textContent = "Couldn’t copy. Select the text and copy it instead."
  }
  setTimeout(() => {
    delete button.dataset.copied
    messages.textContent = ""
  }, 2000)
})
