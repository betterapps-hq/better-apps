// What a browser tab and a page's room agree on.

/** Where a page's text is in its Yjs document. */
export const textField = "text"

/**
 * Asks whether the connection still works. Cloudflare answers it for a room that sleeps, so it stays asleep. To hear
 * that its changes are saved, a tab sends any other message after them, and the room sends it back.
 */
export const ping = { request: "ping", response: "pong" } as const
