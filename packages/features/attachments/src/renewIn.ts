// A record whose files have signed URLs loads again this long before the first expires, and never more often than
// `renewAtMostEvery`, in case the browser's clock is far ahead of the server's.
const renewEarly = 60_000
const renewAtMostEvery = 10_000
// The longest delay `setTimeout` takes.
const longestTimeout = 2 ** 31 - 1

/** How long until a record's files should load again for fresh signed URLs, or `null` when none are signed. */
export function renewIn(files: readonly { urlExpiresAt: Date | string | null }[], now: number): number | null {
  const expiries = files.flatMap((file) => (file.urlExpiresAt ? [new Date(file.urlExpiresAt).getTime()] : []))
  if (expiries.length === 0) {
    return null
  }
  return Math.min(Math.max(renewAtMostEvery, Math.min(...expiries) - renewEarly - now), longestTimeout)
}
