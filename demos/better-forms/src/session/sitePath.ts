/**
 * A path on this site to return to after signing in, or `undefined` for anything that would leave it, such as
 * `//evil.example` or `/\evil.example`, which browsers read as other sites.
 */
export function sitePath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return undefined
  }
  const base = "http://site.invalid"
  try {
    const url = new URL(value, base)
    // `/.//evil.example` is on this site, but the path left of it leads to another. Coming back to this page would never
    // end.
    const isPage = url.origin === base && !url.pathname.startsWith("//") && url.pathname !== "/sign-in"
    return isPage ? `${url.pathname}${url.search}${url.hash}` : undefined
  } catch {
    return undefined
  }
}
