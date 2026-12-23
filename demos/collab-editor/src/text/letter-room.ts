// The Durable Object that keeps one letter's text and passes changes between the pages that have it open. The rooms app
// imports it too. Only this file and `text-link.ts` know that the two sides speak y-partyserver.
import type { Connection, ConnectionContext } from "partyserver"
import { YServer } from "y-partyserver"
import { applyUpdate, encodeStateAsUpdate } from "yjs"
import { firstText } from "./first-text"
import { ping } from "./protocol"
import { createTextStore } from "./text-store"
import { createTickets } from "./tickets"

/** What a connection remembers while its room sleeps. */
interface Stay {
  /** When its page has to ask the app's server to let it in again. */
  until: number
}

/** Milliseconds between checks of whether a page may still have the letter open. */
const accessMs = 15 * 60_000
/** How many updates a letter gathers before they're merged into one. */
const mostUpdates = 500

/** How y-partyserver marks a message that isn't part of the text. */
const framed = (message: string) => `__YPS:${message}`

export class LetterRoom extends YServer {
  // Lets the room sleep while its pages stay connected.
  static override options = { hibernate: true }

  readonly #store = createTextStore(this.ctx.storage)
  readonly #tickets = createTickets()
  #updates = 0

  constructor(...given: ConstructorParameters<typeof YServer>) {
    super(...given)
    // Cloudflare answers these itself, without waking the room.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(framed(ping.request), framed(ping.response)))
  }

  /** Lets one page in. The app's server calls it once it has checked who's asking. */
  admit(): string {
    return this.#tickets.give()
  }

  override async fetch(request: Request): Promise<Response> {
    const isIn = this.#tickets.take(new URL(request.url).searchParams.get("ticket"))
    return isIn ? super.fetch(request) : new Response(null, { status: 403 })
  }

  override async onLoad(): Promise<void> {
    const saved = this.#store.load()
    for (const update of saved) {
      applyUpdate(this.document, update)
    }
    this.#updates = saved.length
    this.document.on("update", (update) => this.#save(update))
    if (saved.length === 0) {
      applyUpdate(this.document, firstText(this.name))
    }
  }

  override async onConnect(connection: Connection<Stay>, context: ConnectionContext): Promise<void> {
    const until = Date.now() + accessMs
    connection.setState({ until })
    const alarm = await this.ctx.storage.getAlarm()
    if (alarm === null || alarm > until) {
      await this.ctx.storage.setAlarm(until)
    }
    await super.onConnect(connection, context)
  }

  /** Closes the connections whose time is up. Their pages ask to come back, and the app's server checks them again. */
  override async onAlarm(): Promise<void> {
    const ends = []
    for (const connection of this.getConnections<Stay>()) {
      const until = connection.state?.until ?? 0
      if (until <= Date.now()) {
        connection.close(1000, "Ask to open the letter again.")
      } else {
        ends.push(until)
      }
    }
    if (ends.length > 0) {
      await this.ctx.storage.setAlarm(Math.min(...ends))
    }
  }

  /**
   * Sends a page's message back. Everything it sent before is saved by then: the room handles messages in order, and
   * Cloudflare holds what a room sends until what it wrote is safe.
   */
  override onCustomMessage(connection: Connection, message: string): void {
    this.sendCustomMessage(connection, message)
  }

  #save(update: Uint8Array): void {
    this.#updates += 1
    if (this.#updates > mostUpdates) {
      this.#store.replaceAll(encodeStateAsUpdate(this.document))
      this.#updates = 1
    } else {
      this.#store.add(update)
    }
  }
}
