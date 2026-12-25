// The Durable Object that keeps one page's text and passes changes between the tabs that have it open. The rooms app
// imports it too. Only this file and `textLink.ts` know that the two sides speak y-partyserver.
import type { Connection, ConnectionContext } from "partyserver"
import { YServer } from "y-partyserver"
import { applyUpdate, encodeStateAsUpdate } from "yjs"
import { firstText } from "./firstText"
import { outlineOf, type PageOutline } from "./outline"
import { ping } from "./protocol"
import { createTextStore } from "./textStore"
import { createTickets } from "./tickets"

/** What the app's server lets a tab do. */
export interface Pass {
  /** Whether it may change the text, and not only read it. */
  canWrite: boolean
}

/** What a connection remembers while its room sleeps. */
interface Stay extends Pass {
  /** When its tab has to ask the app's server to let it in again. */
  until: number
}

/** Milliseconds between checks of whether a tab may still have the page open. */
const accessMs = 15 * 60_000
/** How many updates a page gathers before they're merged into one. */
const mostUpdates = 500
/** Tells the room which connections may write, from `fetch` to `onConnect`. A tab can't set it. */
const passHeader = "x-page-pass"

/** How y-partyserver marks a message that isn't part of the text. */
const framed = (message: string) => `__YPS:${message}`

export class PageRoom extends YServer {
  // Lets the room sleep while its tabs stay connected.
  static override options = { hibernate: true }

  readonly #tickets = createTickets<Pass>()
  #updates = 0

  constructor(...given: ConstructorParameters<typeof YServer>) {
    super(...given)
    // Cloudflare answers these itself, without waking the room.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(framed(ping.request), framed(ping.response)))
  }

  /** Lets one tab in. The app's server calls it once it has checked who's asking. */
  admit(pass: Pass): string {
    return this.#tickets.give(pass)
  }

  /** The page's title and words right now. */
  async outline(): Promise<PageOutline> {
    // Going through a request makes sure the text is loaded.
    const response = await super.fetch(new Request("https://room.invalid/outline"))
    return response.json()
  }

  /** Has every tab ask the app's server again, such as after someone's role changed. */
  recheck(): void {
    for (const connection of this.getConnections()) {
      connection.close(1000, "Ask to open the page again.")
    }
  }

  /** Deletes the text for good. The app's server has deleted the page by then, so no tab gets back in. */
  async clear(): Promise<void> {
    this.recheck()
    await this.ctx.storage.deleteAll()
  }

  override async fetch(request: Request): Promise<Response> {
    const pass = this.#tickets.take(new URL(request.url).searchParams.get("ticket"))
    if (!pass) {
      return new Response(null, { status: 403 })
    }
    const headers = new Headers(request.headers)
    headers.set(passHeader, JSON.stringify(pass))
    return super.fetch(new Request(request, { headers }))
  }

  /** Only `outline` gets here. */
  override onRequest(): Response {
    return Response.json(outlineOf(this.document))
  }

  override async onLoad(): Promise<void> {
    const store = createTextStore(this.ctx.storage)
    const saved = store.load()
    for (const update of saved) {
      applyUpdate(this.document, update)
    }
    this.#updates = saved.length
    this.document.on("update", (update) => {
      this.#updates += 1
      if (this.#updates > mostUpdates) {
        store.replaceAll(encodeStateAsUpdate(this.document))
        this.#updates = 1
      } else {
        store.add(update)
      }
    })
    if (saved.length === 0) {
      applyUpdate(this.document, firstText(this.name))
    }
  }

  override async onConnect(connection: Connection<Stay>, context: ConnectionContext): Promise<void> {
    const until = Date.now() + accessMs
    const { canWrite } = JSON.parse(context.request.headers.get(passHeader) ?? "{}") as Partial<Pass>
    connection.setState({ until, canWrite: canWrite === true })
    const alarm = await this.ctx.storage.getAlarm()
    if (alarm === null || alarm > until) {
      await this.ctx.storage.setAlarm(until)
    }
    await super.onConnect(connection, context)
  }

  override isReadOnly(connection: Connection<Stay>): boolean {
    return connection.state?.canWrite !== true
  }

  /** Closes the connections whose time is up. Their tabs ask to come back, and the app's server checks them again. */
  override async onAlarm(): Promise<void> {
    const ends = []
    for (const connection of this.getConnections<Stay>()) {
      const until = connection.state?.until ?? 0
      if (until <= Date.now()) {
        connection.close(1000, "Ask to open the page again.")
      } else {
        ends.push(until)
      }
    }
    if (ends.length > 0) {
      await this.ctx.storage.setAlarm(Math.min(...ends))
    }
  }

  /**
   * Sends a tab's message back. Everything it sent before is saved by then: the room handles messages in order, and
   * Cloudflare holds what a room sends until what it wrote is safe.
   */
  override onCustomMessage(connection: Connection, message: string): void {
    this.sendCustomMessage(connection, message)
  }
}
