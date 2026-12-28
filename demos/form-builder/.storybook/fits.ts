import { expect } from "storybook/test"

/** Checks that a page fits its window, so nobody has to scroll sideways to read it. */
export async function fits(): Promise<void> {
  const { scrollWidth, clientWidth } = document.documentElement
  await expect(scrollWidth, "The page is wider than its window").toBeLessThanOrEqual(clientWidth)
}
