// Runs as soon as the list exists, so nothing moves after it has been drawn.
if (matchMedia("(width < 720px)").matches) {
  for (const answer of document.querySelectorAll("[data-answers] details:not([data-stays-open])")) {
    answer.open = false
  }
}
