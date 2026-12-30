import { attachmentsHttp } from "@better-apps/attachments/http"
import { commentsHttp } from "@better-apps/comments/http"
import { mentionsHttp } from "@better-apps/mentions/http"
import { presenceHttp } from "@better-apps/presence/http"
import { reactionsHttp } from "@better-apps/reactions/http"
import { shortLinksHttp } from "@better-apps/short-links/http"
import { createBetterAppsClient } from "better-apps/client"
import type { App } from "../src/appTypes"
import { findWords } from "../src/comments/findWords"
import { pageSubject } from "../src/subjects"
import { firstDoc } from "../src/text/firstText"
import { textsHttp } from "../src/text/textsHttp"
import type { Browser } from "./browser"
import { pass, second } from "./clock"

/** Someone's client for the features, as their own page would make it. */
export const clientOf = (browser: Browser) =>
  createBetterAppsClient<App>({
    fetch: browser.fetch,
    http: {
      attachments: attachmentsHttp,
      comments: commentsHttp,
      mentions: mentionsHttp,
      presence: presenceHttp,
      reactions: reactionsHttp,
      shortLinks: shortLinksHttp,
      texts: textsHttp
    }
  })

/** Comments on some words of a sample page, as someone who selected them would. Returns the thread and its comment. */
export async function commentOn(browser: Browser, pageId: string, quote: string, text: string) {
  const words = findWords(firstDoc(pageId), quote)
  if (!words) {
    throw new Error(`The page doesn’t say “${quote}”.`)
  }
  const made = await clientOf(browser).comments.createThread({
    ...pageSubject(pageId),
    anchor: { kind: "words", value: words },
    comment: { text }
  })
  await pass(second)
  return made
}

/** Replies in a thread, a second after what was said before. */
export async function replyIn(browser: Browser, threadId: string, text: string) {
  const { comment } = await clientOf(browser).comments.reply({ threadId, text })
  await pass(second)
  return comment
}
