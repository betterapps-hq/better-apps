// Shows words someone else just wrote in their color, which dries to the letter's own over a few seconds. The styles do
// the drying; this keeps track of where the new words are and whose they are.
import { Extension } from "@tiptap/core"
import { isChangeOrigin } from "@tiptap/extension-collaboration"
import type { Node } from "@tiptap/pm/model"
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state"
import { Mapping, StepMap } from "@tiptap/pm/transform"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"
import type { Doc, Transaction as SharedTransaction } from "yjs"

/** Milliseconds until new words look like the rest. The styles take as long. */
const dryMs = 3000

const key = new PluginKey<DecorationSet>("freshInk")

/** The color of what a page writes, as a style the letter's page sets for each writer it knows. */
export const inkVariable = (writer: number) => `--ink-${writer}`

/** What changed between two versions of the text: where it starts, and where it ends in each. */
export function changeBetween(before: Node, after: Node): { start: number; oldEnd: number; newEnd: number } | null {
  const start = before.content.findDiffStart(after.content)
  const end = before.content.findDiffEnd(after.content)
  if (start === null || !end) {
    return null
  }
  // Typing a letter beside the same one, such as the second "l" in "all", makes the two searches cross.
  const crossed = Math.max(0, start - Math.min(end.a, end.b))
  return { start, oldEnd: end.a + crossed, newEnd: end.b + crossed }
}

/** The one page that wrote what a change brings, or `null` for none or several, as after a time without connection. */
export function writerOf({ beforeState, afterState }: Pick<SharedTransaction, "beforeState" | "afterState">) {
  const writers = [...afterState].filter(([client, clock]) => clock > (beforeState.get(client) ?? 0))
  const [only] = writers
  return only && writers.length === 1 ? only[0] : null
}

/** Moves what's still drying along with a change from someone else, and adds what they wrote. */
function applyShared(fresh: DecorationSet, { before, doc }: Transaction, writer: number | null): DecorationSet {
  const change = changeBetween(before, doc)
  if (!change) {
    return fresh
  }
  const { start, oldEnd, newEnd } = change
  // The change itself replaces whole blocks, which would dry every word in them at once.
  const moved = fresh.map(new Mapping([new StepMap([start, oldEnd - start, newEnd - start])]), doc)
  if (writer === null || newEnd <= oldEnd) {
    return moved
  }
  const style = `--wet: var(${inkVariable(writer)}, var(--ink))`
  return moved.add(doc, [
    Decoration.inline(start, newEnd, { class: "fresh-ink", style }, { driesAt: Date.now() + dryMs })
  ])
}

const isDry = ({ driesAt }: { driesAt?: number }) => driesAt !== undefined && driesAt <= Date.now()

/** Stops marking words once they're dry, a second's worth at a time. */
function dryIn(view: EditorView) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const dry = () => {
    timer = undefined
    // Drawing the text again would interrupt someone who's choosing a character.
    if (!view.composing) {
      view.dispatch(view.state.tr.setMeta(key, "dry").setMeta("addToHistory", false))
    }
    wait()
  }
  const wait = () => {
    if (timer === undefined && key.getState(view.state) !== DecorationSet.empty) {
      timer = setTimeout(dry, 1000)
    }
  }
  return { update: wait, destroy: () => clearTimeout(timer) }
}

export const FreshInk = Extension.create<{ doc: Doc }>({
  name: "freshInk",
  addProseMirrorPlugins() {
    const { doc: shared } = this.options
    let writer: number | null = null
    const remember = (change: SharedTransaction) => {
      writer = writerOf(change)
    }
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, fresh) {
            if (transaction.getMeta(key) === "dry") {
              return fresh.remove(fresh.find(undefined, undefined, isDry))
            }
            if (!transaction.docChanged) {
              return fresh
            }
            return isChangeOrigin(transaction)
              ? applyShared(fresh, transaction, writer)
              : fresh.map(transaction.mapping, transaction.doc)
          }
        },
        props: { decorations: (state) => key.getState(state) },
        view(view) {
          // Yjs says this before the editor takes the change.
          shared.on("beforeObserverCalls", remember)
          const drying = dryIn(view)
          return {
            update: drying.update,
            destroy() {
              shared.off("beforeObserverCalls", remember)
              drying.destroy()
            }
          }
        }
      })
    ]
  }
})
