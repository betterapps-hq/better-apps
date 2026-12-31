import { expect } from "storybook/test"

/** What stands side by side in the bar over a page, from left to right. */
const inTheBar = () =>
  [...document.querySelectorAll(".top-bar > .tabs, .top-start > *, .top-end > *")]
    .filter((part) => part.checkVisibility() && !["absolute", "fixed"].includes(getComputedStyle(part).position))
    .map((part) => {
      const { left, right } = part.getBoundingClientRect()
      return { words: part.textContent, left, right }
    })
    .sort((one, other) => one.left - other.left)

/** How much of the name in the bar has to be there, in pixels, unless it's shorter. */
const leastOfName = 80

/**
 * Checks that a page fits its window: nobody has to scroll sideways, nothing in its bar covers something else, and the
 * name there can be read.
 */
export async function fits(): Promise<void> {
  const { scrollWidth, clientWidth } = document.documentElement
  await expect(scrollWidth, "The page is wider than its window").toBeLessThanOrEqual(clientWidth)
  const covered = inTheBar().filter(({ right }, at, parts) => right > (parts[at + 1]?.left ?? clientWidth) + 1)
  await expect(covered, "Something in the bar is covered").toEqual([])
  const squeezed = [...document.querySelectorAll(".top-name")]
    .filter((name) => name.checkVisibility() && name.clientWidth < Math.min(name.scrollWidth, leastOfName))
    .map((name) => ({ words: name.textContent, width: name.clientWidth }))
  await expect(squeezed, "The name in the bar has no room").toEqual([])
}
