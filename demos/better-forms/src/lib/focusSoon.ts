/** Moves the focus to something that's about to be on the page, by its id. */
export function focusSoon(id: string): void {
  setTimeout(() => document.getElementById(id)?.focus())
}
