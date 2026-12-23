// This tab's own values: what the room took, with the changes it hasn't answered yet on top. A refused change drops out,
// so the page never shows a value nobody else can get.
import type { JsonObject } from "./protocol.js"

interface Change {
  changes: JsonObject
  /** The number of the message that first carried it, or `null` until one does. Every later one repeats it. */
  first: number | null
  /** The number of the message it stands or falls with, or `null` while it waits to go, or to go again. */
  seq: number | null
}

interface Sent {
  seq: number
  value: JsonObject
  /** Whether a message before it was refused, so this one may be refused only for what it repeated. */
  isTainted: boolean
}

/** Keeps this tab's own values for one record. */
export function createValues() {
  let taken: JsonObject | null = null
  let pending: Change[] = []
  let sent: Sent[] = []
  let current: JsonObject | null = null
  let seq = 0
  /** Whether to send every value again, even without a change. */
  let isDue = false

  const refresh = () => {
    const next = pending.length === 0 ? taken : Object.assign({}, taken, ...pending.map(({ changes }) => changes))
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      current = next as JsonObject | null
    }
  }
  const answer = (answered: number): Sent | undefined => {
    const found = sent.find((message) => message.seq === answered)
    sent = sent.filter((message) => message.seq > answered)
    return found
  }

  return {
    /** The values now, or `null` before any. The same object until they change. */
    current: () => current,
    change(changes: JsonObject) {
      const last = pending.at(-1)
      // Changes that wait go in one message, so they're one change until then, however many come.
      if (last?.first === null) {
        last.changes = { ...last.changes, ...changes }
      } else {
        pending.push({ changes, first: null, seq: null })
      }
      refresh()
    },
    /** Whether the room should hear about a change in these keys, or in any. */
    hasUnsent: (keys: readonly string[] | null): boolean =>
      isDue ||
      pending.some(
        (change) => change.seq === null && (keys === null || keys.some((key) => Object.hasOwn(change.changes, key)))
      ),
    /** The next message with every value, which the room answers by its number. */
    send(): { seq: number; value: JsonObject } {
      seq += 1
      isDue = false
      for (const change of pending) {
        change.first ??= seq
        change.seq ??= seq
      }
      const message = { seq, value: current ?? {} }
      sent.push({ ...message, isTainted: false })
      return message
    },
    accept(answered: number) {
      const message = answer(answered)
      if (message) {
        taken = message.value
        // Its value has every change sent by then, also those that wait to go again after a refusal.
        pending = pending.filter((change) => change.first === null || change.first > answered)
        refresh()
      }
    },
    /** Takes a refused message's changes back. Returns whether some of them should go again without the refused ones. */
    reject(answered: number): boolean {
      const message = answer(answered)
      if (!message) {
        return false
      }
      if (message.isTainted) {
        for (const change of pending) {
          change.seq = change.seq === answered ? null : change.seq
        }
        return true
      }
      pending = pending.filter((change) => change.seq !== answered)
      for (const later of sent) {
        later.isTainted = true
      }
      refresh()
      return false
    },
    /** Sends every value again, since the room may not have what was sent. */
    resend() {
      isDue = true
      sent = []
      if (pending.length > 0) {
        pending = [
          { changes: Object.assign({}, ...pending.map(({ changes }) => changes)) as JsonObject, first: null, seq: null }
        ]
      }
    },
    clear() {
      taken = null
      pending = []
      sent = []
      current = null
      isDue = false
    }
  }
}
