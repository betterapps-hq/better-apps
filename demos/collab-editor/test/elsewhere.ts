// Someone else, with a page open in a tab of their own. Their tab has no screen, only what one sends and gets: the
// app's own editor on its own copy of the page, connected to the page's room and to who's here.
import { createPresenceClient } from "@better-apps/presence/client"
import { Editor } from "@tiptap/core"
import { Doc } from "yjs"
import type { App } from "../src/appTypes"
import { extensionsFor } from "../src/editor/extensions"
import { findCaret, shareCaret } from "../src/editor/sharedCaret"
import { isMember, type Someone } from "../src/people/person"
import { pageSubject, spaceSubject } from "../src/subjects"
import { outlineOf } from "../src/text/outline"
import { connectText, type TextStatus } from "../src/text/textConnection"
import type { Browser } from "./browser"
import { clientOf } from "./client"
import { openDay } from "./openDay"
import { rangeOf } from "./rangeOf"
import { whenOver } from "./window"

/** Has someone open a page in another tab. Without a page, they're on another screen of the space. */
export function openElsewhere(browser: Browser, pageId: string | null = null) {
  const client = clientOf(browser)
  const presence = createPresenceClient<App>(client)
  const space = presence.record(spaceSubject(openDay.spaceId))
  const page = presence.record(pageSubject(pageId ?? ""))
  const doc = new Doc()
  const editor = new Editor({ element: document.createElement("div"), extensions: extensionsFor(doc) })
  let status: TextStatus = "opening"
  let said = 0

  space.start({ pageId, caret: null, writer: null, revision: 0 })
  const closers = [space.open()]
  if (pageId !== null) {
    page.start({ caret: null, isPointing: false, writer: null, said: 0 })
    closers.push(
      page.open(),
      connectText({
        doc,
        open: async (signal) => {
          const opened = await client.texts.open({ pageId }, { signal })
          const writer = opened.canWrite ? doc.clientID : null
          page.update({ writer })
          space.update({ writer })
          return opened
        },
        onStatus: (next) => {
          status = next
        }
      })
    )
  }
  const close = () => {
    for (const each of closers.splice(0)) {
      each()
    }
    editor.destroy()
  }
  whenOver(() => {
    close()
    browser.cookies.clear()
  })

  const share = () => {
    const places = shareCaret(editor.state)
    if (places) {
      const caret = { ...places, at: performance.now(), since: performance.now() }
      page.update({ caret, isPointing: false })
      space.update({ caret })
    }
  }
  return {
    client,
    page,
    space,
    close,
    /** How the text is doing in their tab. */
    status: () => status,
    /** Whether they've joined everything: the space, and the page's people and text if they have one open. */
    isIn: () =>
      [space, ...(pageId === null ? [] : [page])].every(({ store }) => store.getSnapshot().connection === "open") &&
      (pageId === null || status === "saved"),
    /** The page's title and words in their tab. */
    sees: () => outlineOf(doc),
    /** The page with how its words look and what kind of block they're in. */
    html: () => editor.getHTML(),
    /** Everyone else who's in the page or the space, as their tab knows it. */
    others: (room: "page" | "space"): readonly Someone[] =>
      (room === "page" ? page : space).store.getSnapshot().others.filter(isMember),
    /** Tells everyone in the page that the comments changed, as the app does after each change. */
    announce() {
      said += 1
      page.update({ said })
    },
    /** Selects some words of the page, as everyone else will see. */
    select(words: string) {
      editor.commands.setTextSelection(rangeOf(editor, words))
      share()
    },
    /** Selects from the start of some words to the end of others. */
    selectFrom(first: string, last: string) {
      editor.commands.setTextSelection({ from: rangeOf(editor, first).from, to: rangeOf(editor, last).to })
      share()
    },
    /** The words that someone else in the page has selected. */
    wordsOf(name: string) {
      const caret = page.store.getSnapshot().others.find((person) => person.name === name)?.metadata?.caret
      const range = caret && findCaret(editor.state, caret)
      return range ? editor.state.doc.textBetween(range.anchor, range.head) : null
    },
    /** Puts the caret right after some words. */
    goAfter(words: string) {
      editor.commands.setTextSelection(rangeOf(editor, words).to)
      share()
    },
    /** Writes where their caret is, in place of what they've selected. */
    write(words: string) {
      editor.commands.insertContent(words)
      share()
    },
    erase(words: string) {
      editor.commands.deleteRange(rangeOf(editor, words))
      share()
    }
  }
}

export type OtherTab = ReturnType<typeof openElsewhere>
