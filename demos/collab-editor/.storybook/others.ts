// Other people in the space, for stories that show what they do.
import { expect, waitFor } from "storybook/test"
import type { Browser } from "../test/browser"
import { openElsewhere } from "../test/elsewhere"

/** Has someone open a page in a tab of their own. The app names people in the order they came in. */
export async function readElsewhere(person: Browser, pageId: string) {
  const tab = openElsewhere(person, pageId)
  await waitFor(() => expect(tab.isIn()).toBe(true))
  return tab
}

/** Has someone open a page in a tab of their own, and put their caret right after some words. */
export async function writeElsewhere(person: Browser, pageId: string, words: string) {
  const tab = await readElsewhere(person, pageId)
  tab.goAfter(words)
  return tab
}
