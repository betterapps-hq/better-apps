/** Milliseconds a page has to use its ticket. */
const ticketMs = 60_000

/** Tickets that let a page connect once. A browser can't send its sign-in with a WebSocket, so it brings one of these. */
export function createTickets() {
  const ends = new Map<string, number>()
  const isOver = (end: number) => end <= Date.now()

  return {
    give(): string {
      for (const [ticket, end] of ends) {
        if (isOver(end)) {
          ends.delete(ticket)
        }
      }
      const ticket = crypto.randomUUID()
      ends.set(ticket, Date.now() + ticketMs)
      return ticket
    },
    /** Whether a ticket is good. It isn't any more after this. */
    take(ticket: string | null): boolean {
      const end = ticket === null ? undefined : ends.get(ticket)
      if (ticket === null || end === undefined) {
        return false
      }
      ends.delete(ticket)
      return !isOver(end)
    }
  }
}
