/** Shows the install command for whichever feature is picked. */
document.addEventListener("change", ({ target }) => {
  if (!(target instanceof HTMLInputElement) || target.name !== "feature") {
    return
  }
  const command = document.querySelector("[data-picked] [data-command]")
  const packageName = command?.querySelector("[data-package]")
  const copy = document.querySelector<HTMLElement>("[data-picked] [data-copy]")
  if (!packageName || !copy) {
    return
  }
  packageName.textContent = target.dataset.package ?? ""
  copy.dataset.copy = command?.textContent?.trim().replace(/\s+/g, " ")
})
