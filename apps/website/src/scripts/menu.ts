/** Opens and closes the phone menu, and closes it after a link to another part of the same page. */
const menu = document.querySelector<HTMLDialogElement>("#phone-menu")

document.addEventListener("click", (event) => {
  if (!menu || !(event.target instanceof Element)) {
    return
  }
  if (event.target.closest("[data-open-menu]")) {
    menu.showModal()
  } else if (event.target.closest("[data-close-menu], #phone-menu a")) {
    menu.close()
  }

  // The browser leaves the features menu open when the link in it stays on this page.
  const panel = document.querySelector<HTMLElement>("#features-menu:popover-open")
  if (panel && event.target.closest("#features-menu a")) {
    panel.hidePopover()
  }
})
