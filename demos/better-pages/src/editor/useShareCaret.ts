import { isChangeOrigin } from "@tiptap/extension-collaboration"
import type { Editor } from "@tiptap/react"
import { useEffect, useEffectEvent } from "react"
import type { Caret } from "../roomRules"
import { shareCaret } from "./sharedCaret"

/** Milliseconds without a move after which the caret counts as having rested. */
const restMs = 100

/** Shares where the caret is and when it got there, from when someone first puts it in the page. */
export function useShareCaret(editor: Editor, share: (caret: Caret) => void) {
  const send = useEffectEvent(share)
  useEffect(() => {
    let last = ""
    let at = 0
    let since = 0
    const update = () => {
      const places = editor.isFocused ? shareCaret(editor.state) : null
      const next = JSON.stringify(places)
      if (places && next !== last) {
        const now = performance.now()
        since = now - at > restMs ? now : since
        at = now
        last = next
        send({ ...places, at, since })
      }
    }
    const updateOwn = ({ transaction }: { transaction: Parameters<typeof isChangeOrigin>[0] }) => {
      // Others' changes leave the caret beside the same words.
      if (!isChangeOrigin(transaction)) {
        update()
      }
    }
    editor.on("transaction", updateOwn)
    editor.on("focus", update)
    return () => {
      editor.off("transaction", updateOwn)
      editor.off("focus", update)
    }
  }, [editor])
}
