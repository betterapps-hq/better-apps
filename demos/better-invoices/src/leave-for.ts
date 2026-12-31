/**
 * Loads a page in full, so nothing loaded for the last person or organization stays in the browser. It never settles, so
 * a form that waits for it stays busy until that page shows.
 */
export async function leaveFor(address: string): Promise<never> {
  window.location.assign(address)
  return new Promise<never>(() => undefined)
}
