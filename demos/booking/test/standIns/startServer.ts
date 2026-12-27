import { currentVisit } from "../visit"

/** The request a page's server function would get. */
export function getRequest(): Request {
  const { studio, who } = currentVisit()
  return new Request(studio.url, { headers: who ? studio.identity.headers(who) : {} })
}
