/** Milliseconds a tab has to use its ticket. */
const ticketMs = 60_000

/**
 * Tickets that let a tab connect once. A browser can't send its sign-in with a WebSocket, so it brings one of these,
 * which says what its `Pass` lets it do.
 */
export function createTickets<Pass>() {
  const given = new Map<string, { pass: Pass; end: number }>()
  const isOver = (end: number) => end <= Date.now()

  return {
    give(pass: Pass): string {
      for (const [ticket, { end }] of given) {
        if (isOver(end)) {
          given.delete(ticket)
        }
      }
      const ticket = crypto.randomUUID()
      given.set(ticket, { pass, end: Date.now() + ticketMs })
      return ticket
    },
    /** What a ticket lets its tab do, or `null` when it isn't good. It isn't any more after this. */
    take(ticket: string | null): Pass | null {
      const found = ticket === null ? undefined : given.get(ticket)
      if (ticket === null || !found) {
        return null
      }
      given.delete(ticket)
      return isOver(found.end) ? null : found.pass
    }
  }
}
