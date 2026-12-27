import { expect } from "storybook/test"

// As it is, just wide enough beside the sidebar for a table, and a small laptop, where rows are cards.
const widths = ["", "1060px", "1024px"]

/** Checks at several widths that no table on a page cuts off a row's last cell, or anything to press. */
export async function tablesFit(page: HTMLElement): Promise<void> {
  for (const width of widths) {
    page.style.width = width
    for (const table of page.querySelectorAll(".data-table")) {
      const { right } = table.getBoundingClientRect()
      const cutOff = [...table.querySelectorAll("td :is(a, button, [role='switch']), td:last-child *")].filter(
        (part) => part.getBoundingClientRect().right > right
      )
      await expect(cutOff, `Cut off at a width of ${width || "the whole window"}`).toEqual([])
    }
  }
  page.style.width = ""
}
