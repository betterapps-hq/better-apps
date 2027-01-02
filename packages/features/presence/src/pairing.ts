import { randomHex, type RoomStore } from "./admission.js"
import type { Tab } from "./people.js"
import type { CursorSignal, RoomMessage } from "./protocol.js"

type Pair = { key: string; first: string; second: string; next: "offer" | "answer" | null }

/** Keep just the pairing and negotiation phase across room sleeps. Never persist the session descriptions. */
export function createPairing<Socket extends object>(
  store: RoomStore,
  send: (socket: Socket, message: RoomMessage) => void,
  saved: unknown
) {
  type Member = Tab & { socket: Socket }
  let pair = saved as Pair | undefined
  let replaced = false
  function eligible(members: readonly Member[]) {
    const [first, second] = members
    return (
      members.length === 2 &&
      first &&
      second &&
      first.id !== second.id &&
      members.every((tab) => tab.type === "user" && !tab.limited && tab.status === "present")
    )
  }
  return {
    left(id: string) {
      if (pair && (pair.first === id || pair.second === id)) {
        replaced = true
      }
    },
    sync(members: readonly Member[], stunUrls: readonly string[] | null) {
      const [first, second] = members
      if (!stunUrls || !first || !second || !eligible(members)) {
        if (pair) {
          store.remove("pair")
          for (const tab of members) {
            if (tab.id === pair.first || tab.id === pair.second) {
              send(tab.socket, { peer: null })
            }
          }
          pair = undefined
        }
        return
      }
      if (!replaced && pair && members.every((tab) => tab.id === pair?.first || tab.id === pair?.second)) {
        return
      }
      replaced = false
      const key = randomHex(16)
      pair = { key, first: first.id, second: second.id, next: "offer" }
      store.put("pair", pair)
      send(first.socket, { peer: { id: second.id, key, offer: true, stunUrls } })
      send(second.socket, { peer: { id: first.id, key, offer: false, stunUrls } })
    },
    relay(members: readonly Member[], from: Member, signal: CursorSignal) {
      if (!pair || replaced || pair.key !== signal.key || signal.type !== pair.next || !eligible(members)) {
        return
      }
      const offer = signal.type === "offer"
      const recipient = members.find((tab) => tab.id === (offer ? pair?.second : pair?.first))
      if (!recipient || from.id !== (offer ? pair.first : pair.second)) {
        return
      }
      pair = { ...pair, next: offer ? "answer" : null }
      store.put("pair", pair)
      send(recipient.socket, { signal })
    }
  }
}
