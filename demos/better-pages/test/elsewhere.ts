import { documentOf } from "@better-apps/collaboration/yjs"
// Someone else, with a page open in a tab of their own. Their tab has no screen, only what one sends and gets: the
// app's own editor on its own copy of the page, connected to the page's room and to who's here.
import { Editor } from "@tiptap/core"
import { Doc } from "yjs"
import { extensionsFor } from "../src/editor/extensions"
import { findCaret, shareCaret } from "../src/editor/sharedCaret"
import { watchActivity } from "../src/people/activity"
import { isMember, type Someone } from "../src/people/person"
import { createRooms, members } from "../src/people/useRoom"
import { pageActivity, spaceActivity } from "../src/roomRules"
import { pageSubject, spaceSubject } from "../src/subjects"
import { outlineOf } from "../src/text/outline"
import { textStatus, type TextStatus } from "../src/text/usePageText"
import type { Browser } from "./browser"
import { clientOf } from "./client"
import { openDay } from "./openDay"
import { rangeOf } from "./rangeOf"
import { whenOver } from "./window"

/** Has someone open a page in another tab. Without a page, they're on another screen of the space. */
export function openElsewhere(browser: Browser, pageId: string | null = null) {
  const client = clientOf(browser)
  const rooms = createRooms(client)
  const rawSpace = rooms.record(spaceSubject(openDay.spaceId))
  const rawPage = rooms.record(pageSubject(pageId ?? ""))
  const doc = new Doc()
  let status: TextStatus = "opening"
  let said = 0
  let editor: Editor
  let here = spaceActivity.parse({ pageId, caret: null, writer: null, revision: 0 })
  let there = pageActivity.parse({ caret: null, isPointing: false, writer: null, said: 0 })
  const space = {
    update(patch: Partial<typeof here>) {
      here = spaceActivity.parse({ ...here, ...patch })
      rawSpace.update({ metadata: here })
    }
  }
  const page = {
    update(patch: Partial<typeof there>) {
      there = pageActivity.parse({ ...there, ...patch })
      rawPage.update({ metadata: there })
    },
    type: () => rawPage.update({ typing: true }),
    stopTyping: () => rawPage.update({ typing: false }),
    cursors: { getSnapshot: () => rawPage.snapshot().others.flatMap((p) => (p.cursor ? [{ place: p.cursor }] : [])) },
    shareCursor: (read: () => Parameters<typeof rawPage.move>[0]) => rawPage.move(read()),
    typing: {
      getSnapshot: () =>
        rawPage
          .snapshot()
          .others.filter((p) => p.state.typing)
          .map((p) => ({ personId: p.person }))
    }
  }
  space.update({})
  const closers = [rawSpace.open()]
  if (pageId !== null) {
    page.update({})
    const handle = documentOf(rawPage)
    const changed = () => {
      const state = handle.status()
      if (state.confirmed && !editor) {
        closers.push(handle.bind(doc))
        editor = new Editor({ element: document.createElement("div"), extensions: extensionsFor(doc) })
        const writer = state.canEdit ? doc.clientID : null
        page.update({ writer })
        space.update({ writer })
      }
      status = textStatus(state, rawPage.snapshot().showReconnecting)
    }
    closers.push(rawPage.open(), handle.subscribe(changed), rawPage.subscribe(changed))
  }
  closers.push(
    watchActivity(new EventTarget(), (away) => {
      rawSpace.update({ away })
      if (pageId) {
        rawPage.update({ away })
      }
    })
  )
  const close = () => {
    for (const each of closers.splice(0)) {
      each()
    }
    editor?.destroy()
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
      [rawSpace, ...(pageId === null ? [] : [rawPage])].every((r) => r.snapshot().connection === "open") &&
      (pageId === null || status === "saved"),
    /** The page's title and words in their tab. */
    sees: () => outlineOf(doc),
    /** The page with how its words look and what kind of block they're in. */
    html: () => editor.getHTML(),
    /** Everyone else who's in the page or the space, as their tab knows it. */
    others: (room: "page" | "space"): readonly Someone[] =>
      (room === "page"
        ? members(rawPage.snapshot(), pageActivity)
        : members(rawSpace.snapshot(), spaceActivity)
      ).filter(isMember),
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
    /** Resolve a remote caret against the words this reader has received so far. */
    beforeCaret(name: string) {
      const caret = members(rawPage.snapshot(), pageActivity).find((person) => person.name === name)?.metadata?.caret
      const range = caret && findCaret(editor.state, caret)
      if (!range) {
        return null
      }
      const head = editor.state.doc.resolve(range.head)
      return head.parent.textBetween(0, head.parentOffset)
    },
    /** The words that someone else in the page has selected. */
    wordsOf(name: string) {
      const caret = members(rawPage.snapshot(), pageActivity).find((person) => person.name === name)?.metadata?.caret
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
