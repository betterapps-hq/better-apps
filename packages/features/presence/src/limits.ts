/** What a room and its pages keep to. `maxConnections` and `maxRate` are settings, and the rest protects the room. */
export const limits = {
  /** Connections in a room unless the app sets `maxConnections`. */
  defaultConnections: 100,
  /** The most `maxConnections` takes. */
  maxConnections: 200,
  /** Tabs one person has in a room. The next one takes the place of the tab used longest ago. */
  connectionsPerPerson: 10,
  /** Times one person asks to join in a minute. */
  joinsPerMinute: 30,
  /** Messages a second from one page, and from every page in a room together, unless the app sets `maxRate`. */
  defaultRate: { page: 60, room: 500 },
  /** The most `maxRate` takes. */
  maxRate: { page: 120, room: 1000 },
  /** How many times its share a page can go over before the room drops what it sends. */
  overShare: 3,
  /** The most milliseconds a room gathers changes for before it sends them together. */
  batchMs: 50,
  /** Bytes in a message from a page: `metadata` and both places, with room for the rest. */
  messageBytes: 10 * 1024,
  metadataBytes: 4 * 1024,
  /** Bytes in a cursor's or a selection's place. */
  placeBytes: 2 * 1024,
  imageBytes: 2 * 1024,
  /** Characters in a person's name, and in the place someone types in. */
  nameLength: 200,
  /** Seconds a connection lasts after access was checked, unless the app sets `accessTtl`. */
  accessTtl: 900,
  /** Milliseconds a ticket works for, and a check of someone's access counts for. */
  ticketMs: 60_000,
  /** Milliseconds two servers' clocks may differ by. */
  clockSkewMs: 1000,
  /** Milliseconds between a room asking `sends` again as people come and go. */
  sendsEveryMs: 5000,
  /** Milliseconds between the room's checks for connections that died. */
  checkEveryMs: 60_000,
  /** Milliseconds without a ping after which a connection counts as dead. */
  silentMs: 120_000,
  /** Milliseconds between a page's pings, which are answered without waking the room. */
  pingEveryMs: 30_000
} as const

/** The most messages a second from one page, and from every page in a room together. */
export interface Rate {
  page: number
  room: number
}

/** How many messages a second each page sends in a room with this many connections. */
export function pageShare({ page, room }: Rate, connections: number): number {
  return Math.min(page, room / Math.max(connections, 1))
}

/**
 * How many milliseconds a room gathers changes for when each page sends this many messages a second. It's a little less
 * than pages take between two, so while one person moves, none of their messages waits for the one before.
 */
export function batchMs(share: number): number {
  return Math.min(limits.batchMs, 1000 / share - 5)
}

const encoder = new TextEncoder()

/** Whether a text is at most so many bytes long as UTF-8. */
export function fits(text: string, bytes: number): boolean {
  // Each UTF-16 code unit is one to three bytes, so only texts in between need counting.
  return text.length <= bytes && (text.length * 3 <= bytes || encoder.encode(text).byteLength <= bytes)
}

/** Cuts a text to so many characters, without leaving half of one behind. */
export function cut(text: string, length: number): string {
  return text.length <= length ? text : text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "")
}

/** The name a place someone types in goes by. Pages and rooms cut a long one alike, so they still agree on it. */
export function typingPlace(where: string): string {
  return cut(where, limits.nameLength)
}

/** What's wrong with values too large to share, as JSON, or `null` when they're small enough. */
export function sizeProblem(json: string): string | null {
  return fits(json, limits.metadataBytes)
    ? null
    : `Values shared about a person can be up to ${limits.metadataBytes} bytes as JSON.`
}
