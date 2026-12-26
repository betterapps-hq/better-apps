/** Sends the Cloud page's forms without leaving the page, and says what happened under the field. */
const failed = "That didn’t go through, so you’re not on the list yet. Try again in a few minutes."

document.addEventListener("submit", async (event) => {
  const form = event.target
  if (!(form instanceof HTMLFormElement) || !form.matches("[data-waitlist]")) {
    return
  }
  event.preventDefault()
  const note = form.querySelector("[data-note]")
  const button = form.querySelector("button")
  if (!note || !button) {
    return
  }
  button.disabled = true
  note.textContent = "Sending"
  const response = await fetch(form.action, { method: "POST", body: new FormData(form) }).catch(() => undefined)
  // The list answers in words for the reader. Anything else that went wrong on the way gets the general message.
  const isAnswer = response?.headers.get("content-type")?.startsWith("text/plain")
  note.textContent = (isAnswer && (await response?.text().catch(() => ""))) || failed
  if (response?.ok && isAnswer) {
    form.dataset.sent = ""
  }
  button.disabled = false
})
