import { mentionToken } from "@better-apps/mentions"
import { firstDoc } from "../src/text/firstText"
import { outlineOf } from "../src/text/outline"
import type { Browser } from "../test/browser"
import { commentOn } from "../test/client"
import { minute } from "../test/clock"
import { addPage, openDay } from "../test/openDay"
import { finishWork } from "../test/site"

/** Puts some of the app's sample pages in the space. The first changed last. */
export async function addSamplePages(...ids: readonly string[]): Promise<void> {
  const writers = [openDay.grace, openDay.dorothy, openDay.ada]
  for (const [place, id] of ids.entries()) {
    const { title, words } = outlineOf(firstDoc(id))
    const changedAt = new Date(Date.now() - (place * 95 + 2) * minute)
    await addPage({ id, title, words, changedAt, changedBy: writers[place % writers.length]!.id })
  }
}

/** Has someone mention Ada about some words of the running order. */
export async function mentionAda(who: Browser, words: string, rest: string) {
  const { thread } = await commentOn(who, "open-day-order", words, `${mentionToken(openDay.ada.id)} ${rest}`)
  await finishWork()
  return thread
}
