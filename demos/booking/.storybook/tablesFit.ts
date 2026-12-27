import { expect } from "storybook/test"

/** Checks that no table on a page cuts off a row's last cell, or anything to press. */
export async function tablesFit(page: HTMLElement): Promise<void> {
  for (const table of page.querySelectorAll(".data-table")) {
    const { right } = table.getBoundingClientRect()
    const cutOff = [...table.querySelectorAll("td :is(a, button, [role='switch']), td:last-child *")].filter(
      (part) => part.getBoundingClientRect().right > right
    )
    await expect(cutOff).toEqual([])
  }
}
