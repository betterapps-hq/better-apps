import { changeAccount, sessionOf } from "./accounts"
import { currentVisit } from "./visit"

/** What the site answers a page's own requests with. */
export async function answer(address: string | URL | Request, init?: RequestInit): Promise<Response> {
  const visit = currentVisit()
  const { app, identity, url } = visit.studio
  const request = new Request(address instanceof Request ? address : new URL(address, url), init)
  const first = await visit.answerFirst?.(request)
  if (first) {
    return first
  }
  const [, accountPath] = new URL(request.url).pathname.split("/api/auth")
  if (accountPath && request.method === "POST") {
    const body = (await request.json()) as Record<string, string>
    visit.accountCalls.push([accountPath, body])
    const { who, refused } = changeAccount(visit.who, accountPath, body)
    if (refused) {
      return Response.json({ message: refused }, { status: 401 })
    }
    visit.who = who ?? null
  }
  if (accountPath) {
    return Response.json(sessionOf(visit.who))
  }
  if (visit.who) {
    for (const [name, value] of Object.entries(identity.headers(visit.who))) {
      request.headers.set(name, value)
    }
  }
  return app.handler(request)
}
